import { ask } from "@loft/database/Store";
import type { PluginAction } from "@loft/domain/Access";
import { wordsOfApproval } from "@loft/domain/keyWords";
import type { PluginId } from "@loft/domain/Plugin";
import type { Answer } from "@loft/domain/Request";
import type { ThreadEvent, ThreadId } from "@loft/domain/Thread";
import { Rejected } from "@loft/domain/error";
import type { Person, PersonsMessage } from "@loft/plugin/server/Person";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

import { Requests } from "../access/Requests.ts";
import { Changes } from "../changes/Changes.ts";
import { History } from "../history/History.ts";
import { placeParty, placesIn } from "../history/Mark.ts";
import { MarkStore } from "../history/MarkStore.ts";
import { ThreadInbox } from "../history/ThreadInbox.ts";
import { Site } from "../site/Site.ts";
import { Resumes } from "../threads/Resumes.ts";
import { ThreadEvents } from "../threads/ThreadEvents.ts";
import { Threads } from "../threads/Threads.ts";
import { ThreadWakes } from "../threads/ThreadWakes.ts";
import { makeUsualModel } from "./usualModel.ts";
import type { Asked } from "./waking.ts";

/** Where an answer has its text. */
const SAID = "/text";

const isGiven = (answer: Answer): boolean => answer._tag === "Given";

export const makePluginPerson = Effect.fn("makePluginPerson")(function* (
  asked: Asked,
  actions: Effect.Effect<ReadonlyArray<PluginAction>>,
) {
  const changes = yield* Changes;
  const events = yield* ThreadEvents;
  const marks = yield* MarkStore;
  const history = yield* History;
  const requests = yield* Requests;
  const resumes = yield* Resumes;
  const site = yield* Site;
  const threads = yield* Threads;
  const inbox = yield* ThreadInbox;
  const usualModel = yield* makeUsualModel();
  const wakes = yield* ThreadWakes;

  /** Followers get the beginning of a long text, as the app asks for the rest when somebody looks at it. */
  const whole = Effect.fnUntraced(function* (id: ThreadId, event: ThreadEvent) {
    if (event._tag !== "Turns") {
      return event;
    }
    const turns = yield* Effect.forEach(event.turns, (turn) =>
      Effect.map(
        Effect.forEach(turn.items, (item) =>
          item.content._tag === "Assistant" && item.parts.some(({ path }) => path === SAID)
            ? Effect.map(history.content(id, { position: item.position, path: SAID }), ({ text }) => ({
                ...item,
                content: { ...item.content, text },
              }))
            : Effect.succeed(item),
        ),
        (items) => ({ ...turn, items }),
      ),
    );
    return { ...event, turns } satisfies ThreadEvent;
  });

  /** The one that a person talks to: that of a subagent is the thread that has begun it. */
  const rootOf = Effect.fnUntraced(
    function* (id: ThreadId) {
      let thread = yield* threads.meta(id);
      while (thread.parent !== null) {
        thread = yield* threads.meta(thread.parent.threadId);
      }
      return thread.id;
    },
    (root, id) => Effect.orElseSucceed(root, () => id),
  );

  /** As a plugin has it. */
  return (plugin: PluginId): Person["Service"] => {
    const own = ({ key, attachmentIds = [], place, ...message }: PersonsMessage) => ({
      ...message,
      ...(place === undefined ? {} : { place: { ...place, plugin } }),
      attachmentIds,
      key: `${plugin}:${key}`,
    });
    return {
      begin: Effect.fn("Person.begin")(function* ({ projectId, message, title }) {
        const usual = yield* usualModel(projectId);
        const thread = { place: { projectId }, ...usual, title, message: own(message) };
        return yield* asked(Effect.map(threads.start("user", thread), ({ id }) => id));
      }),
      say: (id, message) => asked(Effect.as(threads.enqueue(id, { source: "user", ...own(message) }), id)),
      stop: Effect.fn("Person.stop")(function* (id, { key, name }) {
        const { state } = yield* threads.meta(id);
        const mine = { plugin, key, name };
        yield* ask(inbox.takeBack(id, placeParty(id, mine).id));
        const at = placesIn(id, yield* threads.markOfTurn(id));
        if (state !== "running" || at.every((one) => one.id !== placeParty(id, mine).id)) {
          return;
        }
        // Its subagents may work while it waits for a limit, and a person who stops them does not want it to go on.
        yield* resumes.cancel(id);
        yield* wakes.stopAll(id);
      }),
      follow: (id, after) => Stream.mapEffect(events.after(id, after), (event) => whole(id, event)),
      asked: changes.topics.pipe(
        Stream.filter((news) => news.includes("requests")),
        Stream.mapEffect(() => requests.open),
      ),
      request: requests.get,
      placesOf: Effect.fn("Person.placesOf")(function* ({ threadId, callId }) {
        const mark = yield* ask(marks.of({ threadId, callId }));
        const places = (mark ?? []).flatMap(({ place }) =>
          place?.plugin === plugin ? [{ threadId: place.threadId, key: place.key, name: place.name }] : [],
        );
        if (places.length === 0) {
          return places;
        }
        const root = yield* rootOf(threadId);
        const itsOwn = places.filter((place) => place.threadId === root);
        return itsOwn.length < places.length && (yield* ask(marks.isPersons(root))) ? itsOwn : places;
      }),
      hears: history.endsForPerson,
      answer: (id, answer) =>
        isGiven(answer)
          ? new Rejected({ reason: { _tag: "Invalid" }, detail: "A secret is only given in the app." })
          : requests.answer(id, answer),
      describe: (approval, foreign) => Effect.map(actions, (all) => wordsOfApproval(approval, all, foreign)),
      linkTo: (id) => `${site.home}/threads/${id}`,
    };
  };
});
