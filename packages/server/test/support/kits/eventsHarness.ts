import type { Line } from "@loft/domain/Permission";
import { waitForSome } from "@loft/domain/testing/waiting";
import type { Answer } from "@loft/domain/Request";
import type { Settings } from "@loft/domain/Settings";
import type { NewSubscription } from "@loft/domain/Subscription";
import type * as Thread from "@loft/domain/Thread";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";

import { Requests } from "../../../src/access/Requests.ts";
import { Subscriptions } from "../../../src/events/Subscriptions.ts";
import { Threads } from "../../../src/threads/Threads.ts";
import { Projects } from "../../../src/projects/Projects.ts";
import { askedBy, thread, zone } from "../loft/acting.ts";
import { onServer } from "../loft/loftTest.ts";
import { makeServers } from "../fakes/McpServersTest.ts";
import { makeEventTracker } from "../fakes/mcpTracker.ts";
import { configure } from "../saidSettings.ts";
import { EVERYTHING, projectSays } from "../policies.ts";
import { itemsOf } from "../threads.ts";

/** What a thread was woken with, a list for each message. */
const wakesIn = (items: ReadonlyArray<Thread.Item>) =>
  items.flatMap(({ content }) => (content._tag === "Wake" ? [content.happenings] : []));
export const titles = (happenings: ReadonlyArray<Thread.Happening> | undefined) =>
  happenings?.map((one) => (one._tag === "Event" ? JSON.parse(one.data).title : one._tag));

/** A tracker of its own for a file of tests, with what is done with its events. */
export const makeEvents = Effect.gen(function* () {
  const servers = makeServers();
  const tracker = yield* makeEventTracker();
  const name = servers.add("tracker", tracker.url);
  const QUIET = Duration.millis(200);
  const options = { mcpServers: servers.layer, eventQuiet: QUIET };
  /** After each test, or the threads of earlier ones would go on to work. */
  const tidied = Effect.ensuring(
    onServer(
      Effect.gen(function* () {
        const { list, end } = yield* Subscriptions;
        yield* Effect.forEach(yield* list, ({ id }) => end(id, "person"), { discard: true });
      }),
    ).pipe(Effect.orDie),
  );

  const allowed: Settings = { equipment: { "mcp/tracker": "on" } };

  /** An idle thread of a project with these settings, looked at by the person. Nothing is asked without other lines. */
  const listener = Effect.fnUntraced(function* (settings: Settings = {}, lines: ReadonlyArray<Line> = EVERYTHING) {
    const { id: zoneId } = yield* zone;
    const projects = yield* Projects;
    const project = yield* projects.make({
      parentId: null,
      zoneId,
      name: "p",
      settings: { ...allowed, ...settings },
    });
    yield* projectSays(project.id, ...lines);
    const started = yield* thread([], project.id);
    yield* (yield* Threads).update(started.id, { unread: false });
    return {
      ...started,
      setSettings: (changed: Settings) => configure(project.id, { settings: changed }),
    };
  });

  const wanted = (more: Partial<NewSubscription> = {}): NewSubscription => ({
    server: name,
    event: "issue.opened",
    arguments: {},
    note: "Look at it",
    until: { events: null, at: null },
    ...more,
  });
  const subscribe = Effect.fnUntraced(function* (id: Thread.ThreadId, more?: Partial<NewSubscription>) {
    return yield* (yield* Subscriptions).subscribe(id, wanted(more));
  });

  const wokenWith = Effect.fnUntraced(function* (
    id: Thread.ThreadId,
    isEnough: (wakes: ReturnType<typeof wakesIn>) => boolean,
  ) {
    const threads = yield* Threads;
    return yield* waitForSome("the thread to be woken, and at rest again")(
      Effect.gen(function* () {
        const items = yield* itemsOf(id);
        const { state } = yield* threads.get(id);
        const isDone = state === "idle" && items.at(-1)?.content._tag === "Assistant";
        return isDone && isEnough(wakesIn(items)) ? wakesIn(items) : undefined;
      }),
    );
  });
  /** Waits until a thread has been woken so often, and its agent is done with it. */
  const woken = (id: Thread.ThreadId, count = 1) => wokenWith(id, (wakes) => wakes.length >= count);
  /** Waits until a thread has been told of as many happenings, in however many messages, and its agent is done with them. */
  const told = (id: Thread.ThreadId, count: number) =>
    Effect.map(
      wokenWith(id, (wakes) => wakes.flat().length >= count),
      (wakes) => wakes.flat(),
    );
  /** Another thread is woken by what comes now: whatever was to come from before has come by then. */
  const nothingMore = Effect.gen(function* () {
    const { id } = yield* listener();
    yield* subscribe(id, { event: "ping" });
    yield* tracker.ping({ title: "last" });
    yield* woken(id);
  });

  const answerWith = Effect.fnUntraced(function* (id: Thread.ThreadId, answer: Answer) {
    const requests = yield* Requests;
    const request = yield* Effect.fromNullishOr((yield* askedBy(id))[0]);
    yield* requests.answer(request.id, answer);
    return request;
  });
  return { tracker, options, tidied, listener, subscribe, woken, told, nothingMore, answerWith };
});
