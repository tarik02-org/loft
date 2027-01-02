import { ask, makeAtomically, orDieAway } from "@loft/database/Store";
import { keepLooking } from "@loft/utils/keepLooking";
import type * as ChatInteraction from "effect/chat/ChatInteraction";
import * as ChatThread from "effect/chat/ChatThread";
import { Button } from "effect/chat/ChatUi";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Queue from "effect/Queue";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import { VALUES } from "../client/ruleWords.ts";
import type { ConnectionId } from "../contract/Chat.ts";
import type { ChatConnection, ChatGroup, MovedChannel } from "../contract/Connections.ts";
import type { About, Fields, Says } from "../rules.ts";
import { asItIs } from "./asItIs.ts";
import { landing } from "../contract/landing.ts";
import { ChatStore } from "./ChatStore.ts";
import { noteLine } from "./ownLines.ts";
import { threadAt } from "./store/ties.ts";

type ListensTo = Fields["listensTo"];

const LOOK_AGAIN = "1 minute";
const AFTER_FAILURE = "5 seconds";
/** The buttons, by whom the bot listens to then. */
const BUTTONS: Readonly<Record<string, ListensTo>> = {
  "chat-listen-me": "me",
  "chat-listen-everybody": "everybody",
};
/** A press says nothing by it: which group it is about is known by the message. */
const VALUE = "group";

const aboutPlace = (place: string): About => ({ _tag: "Place", place });
const askedOf = (name: string) =>
  `I am in the group ${asItIs(name)} now. Whom do I listen to there? Until you say so, I do nothing in it, and keep nothing of what is said there.`;
const saidOf = (name: string, to: ListensTo) =>
  `I am in the group ${asItIs(name)} now.\n\n**I listen to ${to === "me" ? "you alone" : "everybody"} there.** You can change that in Loft, among the rules of this chat.`;

/** Asks the person whom the bot listens to in a group into which others have brought it. The answer is a rule of the place. */
export const makeGroups = Effect.fn("makeGroups")(function* () {
  const store = yield* ChatStore;
  const atomically = yield* makeAtomically();
  /** One for each connection that this server follows. */
  const stirred = new Set<Queue.Queue<void>>();
  const stir = Effect.forEach(stirred, (one) => Queue.offer(one, undefined), { discard: true });

  /** Those that each connection is in, once they are known: nobody is asked before. */
  const joined = new Map<ConnectionId, ReadonlyArray<ChatGroup>>();
  /** While one is given its new ID, it is in none of them by the old one, and must not seem to be left. */
  const inTurn = yield* Semaphore.make(1);

  const saysOf = Effect.fnUntraced(function* (id: ConnectionId, place: string) {
    const about = aboutPlace(place);
    return (yield* store.rules.of(id)).find((rule) => Equal.equals(rule.about, about))?.says ?? {};
  });

  /** Whoever brings the bot back there later has the person asked again. All else that they have said of it stays. */
  const forget = Effect.fnUntraced(
    function* (id: ConnectionId, place: string) {
      const { listensTo: _said, ...says }: Says = yield* saysOf(id, place);
      yield* store.rules.set(id, { about: aboutPlace(place), says });
      yield* store.groups.isGone(id, place);
    },
    atomically,
    orDieAway,
  );

  const askOwner = Effect.fnUntraced(function* (
    connection: ChatConnection,
    direct: string,
    place: string,
    name: string,
  ) {
    const { id, adapter } = connection;
    if (!(yield* ask(store.groups.takeAsking(id, place)))) {
      return undefined;
    }
    const actions = Object.entries(BUTTONS).map(([button, to]) =>
      Button.make({ id: button, label: VALUES.listensTo[to], value: VALUE }),
    );
    const posted = yield* adapter.post(threadAt(direct), { markdown: askedOf(name), actions });
    yield* ask(store.groups.asked(id, place, posted.id));
    return yield* noteLine(store, connection, direct, { messageId: posted.id, words: askedOf(name) });
    // As with a request: whoever ends with it half done has the next server wait.
  }, landing);

  const look = Effect.fnUntraced(function* (
    connection: ChatConnection,
    { allow }: NonNullable<ChatConnection["groups"]>,
    all: ReadonlyArray<ChatGroup>,
  ) {
    const { id, adapter } = connection;
    const there = new Set(all.map(({ thread }) => ChatThread.toString(thread)));
    for (const { place } of (yield* ask(store.groups.of(id))).filter((one) => !there.has(one.place))) {
      yield* forget(id, place);
    }
    const owner = yield* ask(store.owners.of(id));
    for (const { thread, name } of all) {
      const place = ChatThread.toString(thread);
      yield* ask(store.groups.isThere(id, place, name));
      yield* ask(store.rules.know(id, { about: aboutPlace(place), name, kind: null }));
      const { listensTo } = yield* ask(saysOf(id, place));
      yield* allow(thread, listensTo !== undefined);
      if (owner === undefined) {
        continue;
      }
      if (listensTo === undefined) {
        yield* askOwner(connection, owner.direct, place, name);
        continue;
      }
      const messageId = (yield* ask(store.groups.of(id))).find((one) => one.place === place)?.messageId ?? null;
      if (messageId !== null && (yield* ask(store.groups.endAsking(id, place)))) {
        yield* adapter.edit(threadAt(owner.direct), messageId, { markdown: saidOf(name, listensTo) });
      }
    }
  });

  const listen = Effect.fn("Chat.listen")(function* (id: ConnectionId, place: string, to: ListensTo) {
    yield* Effect.gen(function* () {
      const says = yield* saysOf(id, place);
      yield* store.rules.set(id, { about: aboutPlace(place), says: { ...says, listensTo: to } });
    }).pipe(atomically, orDieAway);
    yield* stir;
  });

  return {
    stir,
    listen,
    /** Around what gives one its new ID in the tables. */
    renamed:
      ({ id }: ChatConnection, { from, to }: Pick<MovedChannel, "from" | "to">) =>
      <A, E, R>(rename: Effect.Effect<A, E, R>) =>
        rename.pipe(
          Effect.tap(() =>
            Effect.sync(() => {
              const all = joined.get(id) ?? [];
              const before = all.find(({ thread }) => ChatThread.equals(thread, from));
              if (before !== undefined) {
                const others = all.filter((one) => one !== before && !ChatThread.equals(one.thread, to));
                joined.set(id, [...others, { ...before, thread: to }]);
              }
            }),
          ),
          inTurn.withPermits(1),
        ),
    /** Those of which the person has not said it yet. */
    unanswered: Effect.fnUntraced(function* (id: ConnectionId) {
      const rules = yield* ask(store.rules.of(id));
      const answered = new Set(
        rules.flatMap(({ about, says }) =>
          about._tag === "Place" && says.listensTo !== undefined ? [about.place] : [],
        ),
      );
      return (yield* ask(store.groups.of(id)))
        .filter(({ place }) => !answered.has(place))
        .map(({ place, name }) => ({ place, name }));
    }),
    /** Runs beside a connection. */
    follow: Effect.fnUntraced(function* (connection: ChatConnection) {
      const { groups } = connection;
      if (groups === undefined) {
        return;
      }
      const news = yield* Effect.acquireRelease(
        Effect.tap(Queue.sliding<void>(1), (one) => Effect.sync(() => stirred.add(one))),
        (one) => Effect.sync(() => stirred.delete(one)),
      );
      yield* Effect.addFinalizer(() => Effect.sync(() => joined.delete(connection.id)));
      const following = groups.joined.pipe(
        Stream.runForEach((now) =>
          Effect.suspend(() => {
            joined.set(connection.id, now);
            return Queue.offer(news, undefined);
          }),
        ),
      );
      const looking = keepLooking({
        round: Effect.suspend(() => {
          const all = joined.get(connection.id);
          return all === undefined ? Effect.void : look(connection, groups, all);
        }).pipe(
          inTurn.withPermits(1),
          Effect.catchTag("ChatError", (error) =>
            Effect.logWarning("The person was not asked about a group", { error }),
          ),
          Effect.as(LOOK_AGAIN),
        ),
        news: Queue.take(news),
        broken: "The groups of a chat were not looked at",
        afterBroken: AFTER_FAILURE,
      });
      yield* Effect.all([following, looking], { concurrency: "unbounded", discard: true });
    }, Effect.scoped),
    /** Answers whether it was a press on such a message. Only that of the person counts, by the word of the service. */
    pressed: Effect.fnUntraced(function* (
      { id }: ChatConnection,
      event: ChatInteraction.ButtonClicked | ChatInteraction.SelectChanged,
    ) {
      const to = event._tag === "ButtonClicked" ? BUTTONS[event.id] : undefined;
      if (to === undefined) {
        return false;
      }
      const owner = yield* ask(store.owners.of(id));
      const isOwners = owner?.userId === event.userId && owner.direct === ChatThread.toString(event.thread);
      const group = isOwners
        ? (yield* ask(store.groups.of(id))).find(({ messageId }) => messageId === event.messageId)
        : undefined;
      yield* group === undefined ? Effect.void : listen(id, group.place, to);
      return true;
    }),
  };
});
export type Groups = Effect.Success<ReturnType<typeof makeGroups>>;
