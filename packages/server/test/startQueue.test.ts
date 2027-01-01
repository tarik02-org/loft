import { CallId } from "@loft/domain/CallId";
import { ProjectId } from "@loft/domain/Project";
import type { Thread, ThreadId } from "@loft/domain/Thread";
import { stays, waitUntil } from "@loft/domain/testing/waiting";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { makeThreadsHere } from "./support/kits/threadsHere.ts";

// What agents start beyond what may be at work at once. What they are told as they start it is in
// `startingProjects.test.ts`, and that agents really begin so in `queuedStarts.test.ts`.

const PIER = ProjectId.make("pier");
const QUAY = ProjectId.make("quay");
const SCRIPT = CallId.make("a-script");

interface More {
  readonly projectId?: ProjectId;
  readonly script?: CallId;
}

/** An agent of which so many may be at work, on a server that looks for places once it is told to. */
const starting = Effect.fnUntraced(function* (startedAtOnce: number) {
  const here = yield* makeThreadsHere;
  const server = yield* here.server;
  const { threads, events, takes, finishes, rests } = server;
  yield* here.say(PIER, { startedAtOnce });
  const asker = yield* here.thread({ projectId: PIER });
  const start = Effect.fnUntraced(function* (title: string, { projectId = PIER, script }: More = {}) {
    const by = { threadId: asker, callId: CallId.make(title), isAwaited: true };
    const made = yield* threads.start("beside", { by, projectId, title, task: title, script });
    yield* made.queuedAt === undefined ? Effect.void : events.publish({ _tag: "Queued" });
    return made;
  });
  return {
    ...server,
    here,
    asker,
    start,
    /** Its agent does what it was given. */
    ends: ({ id }: Pick<Thread, "id">) =>
      takes(id).pipe(Effect.andThen(finishes(id, "Done")), Effect.andThen(rests(id))),
    /** How each is that was started, by its title. */
    standing: Effect.map(Effect.orDie(here.store.startedBy(asker)), (all) =>
      Object.fromEntries(all.map(({ title, state, queuedAt }) => [title, queuedAt === undefined ? state : "waits"])),
    ),
    /** What it has heard of these. */
    reports: Effect.map(takes(asker), () =>
      here.itemsOf(asker).flatMap(({ content }) => (content._tag === "Report" ? [content] : [])),
    ),
  };
});
const titlesOf = (...all: ReadonlyArray<Pick<Thread, "id">>) => all.map(({ id }) => id);
const toBegin = (began: ReadonlyArray<ThreadId>, count: number) =>
  Effect.sync(() => [...began]).pipe(waitUntil(`${count} threads to begin`, (now) => now.length >= count));

it.live("has as many at work as may be, and the others begin one by one, the oldest first", () =>
  Effect.gen(function* () {
    const { startQueue, start, ends, standing, began } = yield* starting(2);
    yield* startQueue;
    const [one, two] = [yield* start("one"), yield* start("two")];
    const [three, four] = [yield* start("three"), yield* start("four")];
    expect(yield* standing).toEqual({ one: "running", two: "running", three: "waits", four: "waits" });
    yield* ends(two);
    expect(yield* toBegin(began, 1)).toEqual(titlesOf(three));
    expect(yield* standing).toEqual({ one: "running", two: "idle", three: "running", four: "waits" });
    yield* ends(one);
    expect(yield* toBegin(began, 2)).toEqual(titlesOf(three, four));
  }).pipe(Effect.scoped),
);

it.live("goes on with those that waited as another server begins, each of them once", () =>
  Effect.gen(function* () {
    const { here, start, ends, end } = yield* starting(1);
    const [one, two, three] = [yield* start("one"), yield* start("two"), yield* start("three")];
    // The first server is gone before it has looked for the place.
    yield* ends(one);
    yield* end;
    const [second, third] = [yield* here.server, yield* here.server];
    expect((yield* second.store.workOf(two.id)).isUnfinished).toBe(false);
    yield* Effect.all([second.startQueue, third.startQueue], { concurrency: "unbounded" });
    const began = Effect.sync(() => [...second.began, ...third.began]);
    yield* began.pipe(waitUntil("one to begin", (now) => now.length > 0));
    expect(yield* began.pipe(stays((now) => now.length === 1))).toEqual(titlesOf(two));
    expect((yield* second.threads.get(three.id)).queuedAt).toBeDefined();
  }).pipe(Effect.scoped),
);

it.live("holds a place for one whose subagents work, and none for one that only waits for something", () =>
  Effect.gen(function* () {
    const { here, threads, startQueue, start, ends, takes, rests, began } = yield* starting(1);
    yield* startQueue;
    const [one, two, three] = [yield* start("one"), yield* start("two"), yield* start("three")];
    const helper = yield* threads.createChild({
      parentId: one.id,
      callId: CallId.make("helper"),
      title: "helper",
      task: "Look",
    });
    yield* takes(one.id);
    yield* here.waitsFor(one.id, { _tag: "Subagent", name: "helper", since: Date.now(), threadId: helper.id });
    yield* rests(one.id);
    expect((yield* threads.get(one.id)).state).toBe("idle");
    expect(yield* Effect.sync(() => began.length).pipe(stays((count) => count === 0))).toBe(0);
    yield* here.waitsFor(one.id);
    yield* ends(helper);
    // It hears of its subagent, which is a turn of its own.
    yield* ends(one);
    expect(yield* toBegin(began, 1)).toEqual(titlesOf(two));
    yield* here.waitsFor(two.id, {
      _tag: "Call",
      name: "Run of CI",
      since: Date.now(),
      callId: CallId.make("ci"),
      tool: "repos__read_run",
    });
    yield* takes(two.id);
    yield* rests(two.id);
    expect(yield* toBegin(began, 2)).toEqual(titlesOf(two, three));
  }).pipe(Effect.scoped),
);

it.live(
  "begins none that was forbidden meanwhile, says why to who asked and to the person, and goes on with the next",
  () =>
    Effect.gen(function* () {
      const { here, threads, startQueue, start, ends, began, reports, standing } = yield* starting(1);
      yield* startQueue;
      const one = yield* start("one");
      const [two, three] = [yield* start("two", { projectId: QUAY }), yield* start("three")];
      yield* here.forbid(QUAY);
      yield* ends(one);
      expect(yield* toBegin(began, 1)).toEqual(titlesOf(three));
      expect(yield* standing).toEqual({ one: "idle", two: "failed", three: "running" });
      expect(yield* reports).toMatchObject([
        { threadId: one.id, state: "done" },
        { threadId: two.id, state: "failed", text: "It did not begin. This is not allowed." },
      ]);
      expect(here.itemsOf(two.id).map(({ content }) => content)).toEqual([
        { _tag: "Failure", text: "Not started: your settings no longer let agents start this." },
      ]);
      expect(yield* threads.get(two.id)).toMatchObject({ unread: true, held: 1 });
      expect((yield* here.store.workOf(two.id)).isUnfinished).toBe(false);
    }).pipe(Effect.scoped),
);

it.live("begins none whose model may not be used any more", () =>
  Effect.gen(function* () {
    const { here, startQueue, start, ends, began, reports, standing } = yield* starting(1);
    yield* startQueue;
    const one = yield* start("one");
    const two = yield* start("two", { projectId: QUAY });
    const three = yield* start("three");
    yield* here.say(QUAY, { providers: { demo: false } });
    yield* ends(one);
    expect(yield* toBegin(began, 1)).toEqual(titlesOf(three));
    expect(yield* standing).toEqual({ one: "idle", two: "failed", three: "running" });
    expect((yield* reports).at(-1)).toMatchObject({
      threadId: two.id,
      state: "failed",
      text: expect.stringContaining("Models of demo are turned off"),
    });
  }).pipe(Effect.scoped),
);

it.live("goes by how many may be at work now, not by how many it was before", () =>
  Effect.gen(function* () {
    const { here, startQueue, start, began } = yield* starting(1);
    yield* startQueue;
    yield* start("one");
    const [two, three] = [yield* start("two"), yield* start("three")];
    // It has looked for places by then, and found none.
    expect(yield* Effect.sync(() => began.length).pipe(stays((count) => count === 0))).toBe(0);
    yield* here.say(PIER, { startedAtOnce: 3 });
    yield* here.tellOf("settings");
    expect(yield* toBegin(began, 2)).toEqual(titlesOf(two, three));
  }).pipe(Effect.scoped),
);

it.live("takes only so many that wait, and is of nobody else's", () =>
  Effect.gen(function* () {
    const { here, threads, start, standing } = yield* starting(1);
    yield* Effect.forEach(
      Array.from({ length: 21 }, (_, index) => `${index}`),
      (title) => start(title),
      { discard: true },
    );
    const refused = yield* Effect.flip(start("one more"));
    expect(refused).toMatchObject({ _tag: "Rejected", detail: expect.stringContaining("20 more wait") });
    expect(Object.values(yield* standing).filter((state) => state === "waits")).toHaveLength(20);
    const other = yield* here.thread({ projectId: PIER });
    const by = { threadId: other, callId: CallId.make("other"), isAwaited: true };
    const begun = yield* threads.start("beside", { by, projectId: PIER, title: "other", task: "other" });
    expect(begun.state).toBe("running");
  }).pipe(Effect.scoped),
);

it.live("begins at once for the person, by a message or without one, however many are at work", () =>
  Effect.gen(function* () {
    const { threads, tell, takes, start, standing } = yield* starting(1);
    yield* start("one");
    const [two, three] = [yield* start("two"), yield* start("three")];
    yield* tell(two.id, three.id, "And this, please");
    expect(yield* standing).toEqual({ one: "running", two: "waits", three: "waits" });
    yield* threads.enqueue(two.id, { source: "user", text: "Now" });
    yield* threads.goOn(three.id);
    expect(yield* standing).toEqual({ one: "running", two: "running", three: "running" });
    expect(yield* takes(two.id)).toEqual(["two", "Now"]);
    expect(yield* threads.queued).toEqual([]);
  }).pipe(Effect.scoped),
);

it.live("begins no more once it was stopped, of which the one who asked hears, and goes on for the person", () =>
  Effect.gen(function* () {
    const { here, asker, threads, startQueue, start, ends, takes, began, reports } = yield* starting(1);
    const { stop } = yield* startQueue;
    yield* here.runs(asker, SCRIPT);
    const one = yield* start("one");
    const [two, three] = [yield* start("two"), yield* start("three", { script: SCRIPT })];
    const answer = Effect.flatMap(threads.get(three.id), (now) => threads.answerFor(SCRIPT, asker, now, "take"));
    expect(yield* answer).toBe("open");
    expect(yield* stop(two.id)).toBe(true);
    expect((yield* threads.get(two.id)).result).toBe("stopped");
    expect(yield* stop(three.id)).toBe(true);
    expect(yield* stop(one.id)).toBe(false);
    expect(yield* reports).toMatchObject([
      { threadId: two.id, state: "stopped", text: "It was stopped before it began." },
    ]);
    expect(yield* answer).toMatchObject({ threadId: three.id, state: "stopped" });
    yield* ends(one);
    expect(yield* Effect.sync(() => began.length).pipe(stays((count) => count === 0))).toBe(0);
    yield* threads.goOn(two.id);
    expect(yield* takes(two.id)).toEqual(["two"]);
  }).pipe(Effect.scoped),
);
