import { CallId } from "@loft/domain/CallId";
import type { ThreadId } from "@loft/domain/Thread";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";

import { makeThreadsHere } from "./support/kits/threadsHere.ts";

// Threads that go on by themselves once a limit is reset. That a server does it by itself, that of two only one does, and
// what a provider says of its limits, is in `resumeAtReset.test.ts`.

const HOUR = 3_600_000;
const RESET = 3 * HOUR;

/** A thread whose last run ended at a limit, and that nobody has to look at any more. */
const withLimits = Effect.gen(function* () {
  const here = yield* makeThreadsHere;
  const server = yield* here.server;
  const fail = Effect.fnUntraced(function* (id: ThreadId, resetsAt: number) {
    yield* server.takes(id);
    const error = { error: "No more for now", limit: { resetsAt } };
    yield* here.write(id, { _tag: "Assistant", text: "", thinking: "", toolCalls: [], ...error });
    yield* server.rests(id, "failed");
    yield* server.threads.update(id, { unread: false });
  });
  const limited = Effect.gen(function* () {
    const projectId = yield* here.project;
    const id = yield* here.thread({ projectId });
    yield* server.threads.enqueue(id, { source: "user", text: "work" });
    yield* fail(id, RESET);
    return { id, projectId };
  });
  /** What the server does when it is that late. */
  const dueAt = (at: number) => Effect.andThen(TestClock.setTime(at), server.resumes.due);
  return { ...server, here, fail, limited, dueAt };
});

it.effect("goes on once, a little after the reset, and not again when that ends at a limit too", () =>
  Effect.gen(function* () {
    const { threads, resumes, takes, fail, limited, dueAt } = yield* withLimits;
    const { id } = yield* limited;
    expect(yield* dueAt(RESET - HOUR)).toEqual({ ids: [], next: null });
    yield* resumes.set(id);
    const at = (yield* threads.get(id)).resumesAt ?? 0;
    expect(at).toBeGreaterThan(RESET);
    expect(at).toBeLessThanOrEqual(RESET + HOUR / 12);
    // Clocks differ, so it does not ask on the second.
    expect(yield* dueAt(RESET)).toEqual({ ids: [], next: at });
    expect(yield* dueAt(at)).toEqual({ ids: [id], next: null });
    expect((yield* threads.pending(id)).map(({ message }) => message)).toMatchObject([
      { _tag: "Restart", after: "failed" },
    ]);
    expect(yield* takes(id)).toEqual(["Restart"]);
    yield* fail(id, RESET + 5 * HOUR);
    expect(yield* dueAt(RESET + 6 * HOUR)).toEqual({ ids: [], next: null });
    expect(yield* threads.get(id)).toMatchObject({ state: "failed" });
  }),
);

it.effect("makes up for the time that the server was off, but not when that would surprise", () =>
  Effect.gen(function* () {
    const { threads, resumes, limited, dueAt } = yield* withLimits;
    const [night, days] = [yield* limited, yield* limited];
    yield* resumes.set(night.id);
    expect((yield* dueAt(RESET + 9 * HOUR)).ids).toEqual([night.id]);
    yield* TestClock.setTime(0);
    yield* resumes.set(days.id);
    expect(yield* dueAt(RESET + 48 * HOUR)).toEqual({ ids: [], next: null });
    // Somebody has to hear that it did not.
    const late = yield* threads.get(days.id);
    expect(late).toMatchObject({ state: "failed", unread: true });
    expect(late.resumesAt).toBeUndefined();
  }),
);

it.effect("has its project back from being put aside as it goes on, and says so if its model is turned off", () =>
  Effect.gen(function* () {
    const { threads, here, resumes, limited, dueAt } = yield* withLimits;
    const [aside, off] = [yield* limited, yield* limited];
    yield* resumes.set(aside.id);
    yield* resumes.set(off.id);
    yield* here.settle(aside.projectId);
    yield* here.say(off.projectId, { providers: { demo: false } });
    expect(yield* dueAt(RESET + HOUR)).toEqual({ ids: [aside.id], next: null });
    expect(here.isSettled(aside.projectId)).toBe(false);
    expect(yield* threads.get(off.id)).toMatchObject({ state: "failed", unread: true });
  }),
);

it.effect("does not go on by itself once the person did something else about it", () =>
  Effect.gen(function* () {
    const { threads, resumes, limited } = yield* withLimits;
    const ways: Readonly<Record<string, (id: ThreadId) => Effect.Effect<unknown, unknown>>> = {
      "took it back": resumes.cancel,
      "wrote a message": (id) => threads.enqueue(id, { source: "user", text: "Never mind" }),
      "had it go on": (id) => threads.goOn(id),
      "settled the thread": (id) => threads.update(id, { settled: true }),
      "renamed the thread": (id) => threads.update(id, { title: "Another name", effort: "low" }),
    };
    const seen = yield* Effect.forEach(Object.entries(ways), ([name, way]) =>
      Effect.gen(function* () {
        const { id } = yield* limited;
        yield* resumes.set(id);
        yield* way(id);
        return [name, (yield* threads.get(id)).resumesAt !== undefined];
      }),
    );
    expect(Object.fromEntries(seen)).toEqual({
      "took it back": false,
      "wrote a message": false,
      "had it go on": false,
      "settled the thread": false,
      // That is nothing about the limit.
      "renamed the thread": true,
    });
  }),
);

it.effect("is not set where no limit is ahead, nor for a subagent", () =>
  Effect.gen(function* () {
    const { threads, here, resumes, fail, limited } = yield* withLimits;
    const fine = yield* here.thread();
    const { id } = yield* limited;
    const child = yield* threads.createChild({
      parentId: fine,
      callId: CallId.make("call"),
      title: "helper",
      task: "help",
    });
    yield* fail(child.id, RESET);
    const passed = Effect.andThen(TestClock.setTime(RESET + 1), resumes.set(id));
    const refused = yield* Effect.forEach([resumes.set(fine), resumes.set(child.id), passed], Effect.flip);
    expect(refused.map(({ message }) => message)).toEqual([
      expect.stringContaining("didn't stop at a limit"),
      expect.stringContaining("subagent"),
      expect.stringContaining("reset already"),
    ]);
  }),
);
