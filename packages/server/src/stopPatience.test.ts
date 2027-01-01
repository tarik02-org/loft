import { expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Scope from "effect/Scope";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Latch from "effect/Latch";
import * as TestClock from "effect/testing/TestClock";

import { waitForRest, waitedEnough } from "./stopPatience.ts";

/** After how many seconds a server waits no longer that has another one beside it at these times, in seconds. */
const waits = Effect.fnUntraced(function* (isThere: (second: number) => boolean, alone: Duration.Input = "1 minute") {
  const seconds = Effect.map(Clock.currentTimeMillis, (now) => Math.floor(now / 1000));
  const waiting = yield* Effect.forkChild(
    Effect.andThen(waitedEnough(Duration.fromInputUnsafe(alone), Effect.map(seconds, isThere)), seconds),
    { startImmediately: true },
  );
  yield* TestClock.adjust("1 hour");
  return yield* Fiber.join(waiting);
});

it.effect("is a minute alone, or as long as was said", () =>
  Effect.gen(function* () {
    expect(yield* waits(() => false)).toBe(60);
  }),
);

it.effect("is what was said alone, and that is not for a server with another one beside it", () =>
  Effect.gen(function* () {
    expect(yield* waits(() => false, "5 seconds")).toBe(5);
  }),
);

it.effect("is half an hour beside another one, whatever was said", () =>
  Effect.gen(function* () {
    expect(yield* waits(() => true, "5 seconds")).toBe(30 * 60);
  }),
);

it.effect("counts from when the other one was there last", () =>
  Effect.gen(function* () {
    // It was there until the end of the tenth minute.
    expect(yield* waits((second) => second <= 600)).toBe(660);
  }),
);

it.effect("is longer once another one comes while it waits", () =>
  Effect.gen(function* () {
    expect(yield* waits((second) => second >= 40)).toBe(30 * 60);
  }),
);

it.effect.each(["look", "pause", "shutdown"] as const)("ends even if %s never finishes", (stuck) =>
  Effect.gen(function* () {
    const closed = yield* Latch.make();
    const exited = yield* Latch.make();
    const hangs = Effect.uninterruptible(closed.await);
    const stop = waitForRest({
      alone: Duration.minutes(1),
      look: stuck === "look" ? Effect.as(hangs, true) : Effect.succeed(true),
      pause:
        stuck === "pause" ? Effect.ensuring(Effect.never, hangs) : stuck === "shutdown" ? Effect.void : Effect.never,
      sentAgain: Effect.never,
      exit: Effect.asVoid(exited.open),
    }).pipe(Effect.ensuring(hangs));
    yield* Effect.forkChild(stop, { startImmediately: true });
    yield* Effect.gen(function* () {
      if (stuck !== "shutdown") {
        yield* TestClock.adjust("30 minutes");
      }
      expect(exited.isOpen()).toBe(false);
      yield* TestClock.adjust("30 seconds");
      expect(exited.isOpen()).toBe(true);
    }).pipe(Effect.ensuring(closed.open));
  }),
);

it.effect("a completed handoff does not later exit the process serving the next owner", () =>
  Effect.gen(function* () {
    const exited = yield* Latch.make();
    yield* Effect.scoped(
      Effect.gen(function* () {
        const runtime = yield* Scope.fork(yield* Effect.scope);
        yield* waitForRest({
          alone: Duration.minutes(1),
          look: Effect.succeed(false),
          pause: Effect.void,
          sentAgain: Effect.never,
          exit: Effect.asVoid(exited.open),
          runtime,
        });
      }),
    );
    yield* TestClock.adjust("31 seconds");
    expect(exited.isOpen()).toBe(false);
  }),
);
