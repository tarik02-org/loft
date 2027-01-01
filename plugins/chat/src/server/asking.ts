import { ask } from "@loft/database/Store";
import { leftWords } from "@loft/domain/Request";
import type { Ask, Request, RequestId } from "@loft/domain/Request";
import type { ProjectId } from "@loft/domain/Project";
import type { ThreadId } from "@loft/domain/Thread";
import { Person } from "@loft/plugin/server/Person";
import { Threads } from "@loft/plugin/server/Threads";
import { keepLooking } from "@loft/utils/keepLooking";
import type * as ChatInteraction from "effect/chat/ChatInteraction";
import * as ChatThread from "effect/chat/ChatThread";
import { linkButton } from "effect/chat/ChatUi";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";

import { landing } from "../contract/landing.ts";
import { ChatStore } from "./ChatStore.ts";
import type { StoredAsk } from "./store/asks.ts";
import type { ConnectionId } from "../contract/Chat.ts";
import type { ChatConnection } from "../contract/Connections.ts";
import { asItIs } from "./asItIs.ts";
import { placeOfAsking } from "./deciding.ts";
import { openBelow } from "./openBelow.ts";
import { actionsOf, answerOf, becauseOf, endOf, shownOf } from "./words.ts";
import { threadAt } from "./store/ties.ts";

const LOOK_AGAIN = Duration.minutes(1);
const AFTER_FAILURE = "5 seconds";

const failing = (id: RequestId) =>
  // BOUNDARY: Each approval delivery runs independently; log even storage defects so other requests still reach the person.
  Effect.catchCause((cause) =>
    Effect.logWarning("What waits for the person was not told in a chat", { table: "asks", row: id, error: cause }),
  );

interface AskingOptions {
  readonly connections: Effect.Effect<ReadonlyArray<ChatConnection>>;
}

/** Brings what waits for the person to where they are, and takes their presses. */
export const makeAsking = Effect.fn("makeAsking")(function* ({ connections }: AskingOptions) {
  const store = yield* ChatStore;
  const person = yield* Person;
  const threads = yield* Threads;
  const stirred = yield* Queue.sliding<void>(1);
  /** None until that is known: nothing seems to be over before. */
  let open: ReadonlyArray<Request> | undefined;
  const stir = Effect.asVoid(Queue.offer(stirred, undefined));

  /** The one that a person talks to: that of a subagent is the thread that has begun it. */
  const rootOf = Effect.fnUntraced(function* (id: ThreadId) {
    let thread = yield* threads.get(id);
    while (thread.parent !== null) {
      thread = yield* threads.get(thread.parent.threadId);
    }
    return thread;
  });
  /** What the threads are called whose level has it asked. Only the person alone is told that: others may read elsewhere. */
  const titlesFor = Effect.fnUntraced(function* (connectionId: ConnectionId, asked: Ask, place: string) {
    const ids = becauseOf(asked).flatMap(({ threadId }) => (threadId === null ? [] : [threadId]));
    if (ids.length === 0 || (yield* ask(store.owners.of(connectionId)))?.direct !== place) {
      return undefined;
    }
    const found = yield* Effect.forEach(ids, (id) =>
      Effect.catchTag(threads.get(id), "NotFound", () => Effect.undefined),
    );
    return new Map(found.flatMap((thread) => (thread === undefined ? [] : [[thread.id, thread.title] as const])));
  });
  const shown = Effect.fnUntraced(function* (
    { id: connectionId, adapter }: ChatConnection,
    request: Request,
    { place, always }: { readonly place: string; readonly always?: ProjectId | undefined },
  ) {
    const { id, ask: asked, threadId, programs } = request;
    const thread = yield* rootOf(threadId);
    const words = asked._tag === "Approval" ? yield* person.describe(asked, asItIs) : undefined;
    const link = linkButton({ label: "Open in Loft", url: person.linkTo(threadId) });
    const { text, isWhole } = shownOf(
      asked,
      {
        title: thread.title,
        about: words,
        askedBy: programs,
        titles: yield* titlesFor(connectionId, asked, place),
        isForPerson: (yield* ask(store.owners.of(connectionId)))?.direct === place,
        left: leftWords(request),
      },
      adapter.descriptor,
    );
    return { text, isWhole, actions: actionsOf(asked, id, { link, always, isWhole }, adapter.descriptor) };
  });

  /** Where what a turn asks goes, beside its own thread. What the person has it do in the app is asked only there. */
  const askedAt = Effect.fnUntraced(function* (turn: Parameters<typeof person.placesOf>[0]) {
    const places = yield* person.placesOf(turn);
    const ties = places.length === 0 ? [] : yield* ask(store.ties.some(places.map(({ key }) => key)));
    // Of several it is the one where somebody wrote last. One that was handed on since is no place of this work any more.
    const tie = ties.find((one) => places.some(({ key, threadId }) => key === one.id && threadId === one.threadId));
    const at = tie === undefined ? undefined : yield* Effect.provideService(placeOfAsking(tie), ChatStore, store);
    return tie === undefined || at === undefined ? undefined : { tie, ...at };
  });
  /** Where a request is asked. Nothing is remembered of what somebody else has the agent do. */
  const placeOf = Effect.fnUntraced(function* (request: Request) {
    const at = yield* askedAt(request);
    if (at === undefined) {
      return undefined;
    }
    const isForGood = at.hasAlways && request.programs === undefined;
    return { ...at, always: isForGood ? (yield* rootOf(request.threadId)).projectId : undefined };
  });

  const post = Effect.fnUntraced(function* (all: ReadonlyArray<ChatConnection>, request: Request) {
    const at = yield* placeOf(request);
    const connection = all.find(({ id }) => id === at?.tie.connectionId);
    if (connection === undefined || at === undefined) {
      return;
    }
    const { place, always, isDirect } = at;
    const { threadId } = at.tie;
    const { text, actions } = yield* shown(connection, request, { place, always });
    // A server that ends with it half done would have the next one take it for another's, and wait.
    yield* landing(
      Effect.gen(function* () {
        if (yield* ask(store.asks.take({ requestId: request.id, connectionId: connection.id, threadId, place }))) {
          const { id } = yield* connection.adapter.post(threadAt(place), { markdown: text, actions });
          yield* ask(store.asks.posted(request.id, id));
          // Whoever answers it with words writes to that thread.
          yield* isDirect ? openBelow(store, connection, threadAt(place), id, threadId) : Effect.void;
        }
      }),
    );
  });

  /** A service may say of a press that it was in the place below the message, once answers are to go there. */
  const isAskedAt = Effect.fnUntraced(function* (
    { id, adapter }: ChatConnection,
    { place: asked }: Pick<StoredAsk, "place">,
    place: string,
  ) {
    if (asked === place) {
      return true;
    }
    if ((yield* ask(store.openings.at(id, place))) === undefined) {
      return false;
    }
    const { parent } = yield* Effect.orElseSucceed(adapter.getThread(threadAt(place)), () => ({ parent: undefined }));
    return parent !== undefined && ChatThread.toString(parent) === asked;
  });

  /** Those that say by now that their agent went on. After a restart they are written once more, and are the same. */
  const saidLeft = new Set<RequestId>();
  /** Says that its agent went on without an answer. It can still be answered there. */
  const sayLeft = Effect.fnUntraced(function* (connection: ChatConnection, asked: StoredAsk, request: Request) {
    if (asked.messageId === null) {
      return;
    }
    const always = (yield* placeOf(request))?.always;
    const { text, actions } = yield* shown(connection, request, { place: asked.place, always });
    yield* connection.adapter.edit(threadAt(asked.place), asked.messageId, { markdown: text, actions });
    saidLeft.add(request.id);
  });

  /** Takes the buttons away, and says how it ended. */
  const end = Effect.fnUntraced(function* (connection: ChatConnection, asked: StoredAsk) {
    const request = yield* Effect.catchTag(person.request(asked.requestId), "NotFound", () => Effect.undefined);
    saidLeft.delete(asked.requestId);
    // Another server may know of one that this one has not heard of yet.
    if (request?.answer === null || !(yield* ask(store.asks.end(asked.requestId))) || asked.messageId === null) {
      return;
    }
    const thread = threadAt(asked.place);
    if (request === undefined) {
      return yield* connection.adapter.edit(thread, asked.messageId, { markdown: endOf(null) });
    }
    const { text } = yield* shown(connection, request, asked);
    return yield* connection.adapter.edit(thread, asked.messageId, {
      markdown: `${text}\n\n${endOf(request.answer)}`,
    });
  });

  const round = Effect.gen(function* () {
    const all = yield* connections;
    const now = open;
    if (now === undefined) {
      return LOOK_AGAIN;
    }
    const asked = yield* ask(store.asks.open);
    const known = new Set(asked.flatMap(({ requestId, messageId }) => (messageId === null ? [] : [requestId])));
    for (const request of now.filter(({ id }) => !known.has(id))) {
      yield* failing(request.id)(post(all, request));
    }
    for (const request of now.filter(({ id, leftAt }) => leftAt !== undefined && !saidLeft.has(id))) {
      const one = asked.find(({ requestId }) => requestId === request.id);
      const connection = all.find(({ id }) => id === one?.connectionId);
      yield* one === undefined || connection === undefined
        ? Effect.void
        : failing(request.id)(sayLeft(connection, one, request));
    }
    for (const one of asked.filter(({ requestId }) => !now.some(({ id }) => id === requestId))) {
      const connection = all.find(({ id }) => id === one.connectionId);
      yield* connection === undefined ? Effect.void : failing(one.requestId)(end(connection, one));
    }
    return LOOK_AGAIN;
  });

  /** Where what a thread asks now is asked too, and for the work of which other thread. */
  const asksOf = Effect.fn("Chat.asksOf")(function* (threadId: ThreadId) {
    const at = yield* askedAt({ threadId });
    if (at === undefined || (yield* connections).every(({ id }) => id !== at.tie.connectionId)) {
      return null;
    }
    const { tie, isDirect } = at;
    return {
      connectionId: tie.connectionId,
      place: isDirect ? null : tie.called,
      from: tie.threadId === threadId ? null : tie.threadId,
    };
  });

  return {
    stir,
    asksOf,
    /** Whether the person is asked in their direct chat there for what the thread waits for now. */
    isAskedIn: Effect.fn("Chat.isAskedIn")(function* (connectionId: ConnectionId, threadId: ThreadId) {
      if (open?.some((request) => request.threadId === threadId) !== true) {
        return false;
      }
      const at = yield* asksOf(threadId);
      return at?.connectionId === connectionId && at.place === null;
    }),
    work: Effect.all(
      [
        person.asked.pipe(
          Stream.runForEach((requests) =>
            Effect.andThen(
              Effect.sync(() => {
                open = requests;
              }),
              stir,
            ),
          ),
        ),
        keepLooking({
          round,
          news: Queue.take(stirred),
          broken: "What waits for the person was not looked for",
          afterBroken: AFTER_FAILURE,
        }),
      ],
      { concurrency: "unbounded", discard: true },
    ),
    /**
     * A press counts only if it is the owner's, by the ID that the service says, at this very press. What the message has
     * in it is not believed: what a button is for is looked up by its message.
     */
    pressed: Effect.fn("Chat.pressed")(function* (
      connection: ChatConnection,
      event: ChatInteraction.ButtonClicked | ChatInteraction.SelectChanged,
    ) {
      const owner = yield* ask(store.owners.of(connection.id));
      if (event._tag !== "ButtonClicked" || event.value === undefined || owner?.userId !== event.userId) {
        return;
      }
      const place = ChatThread.toString(event.thread);
      const asked = yield* ask(store.asks.get(event.value, connection.id));
      if (asked === undefined || asked.messageId !== event.messageId || !(yield* isAskedAt(connection, asked, place))) {
        return;
      }
      yield* person.request(asked.requestId).pipe(
        Effect.flatMap(
          Effect.fnUntraced(function* (request) {
            // The rule may be another one since it was asked.
            const always = (yield* placeOf(request))?.always;
            const { isWhole } = yield* shown(connection, request, { place: asked.place, always });
            const answer = answerOf(request.ask, event.id, { always, isWhole });
            yield* answer === undefined ? Effect.void : person.answer(asked.requestId, answer);
          }),
        ),
        // Somebody was first, and the message says so in a moment.
        Effect.ignore,
      );
      yield* stir;
    }),
  };
});
