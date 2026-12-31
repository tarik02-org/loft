import { endWaits } from "@loft/domain/testing/openWaits";
import { stays, waitFor, waitUntil } from "@loft/domain/testing/waiting";
import { expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";

it.effect("says what never came and what was seen last, and ends who waits", () =>
  Effect.gen(function* () {
    let looks = 0;
    const counted = yield* Deferred.make<void>();
    const look = Effect.sync(() => {
      looks = Math.min(looks + 1, 3);
      if (looks === 3) {
        Deferred.doneUnsafe(counted, Effect.void);
      }
      return { looks };
    });
    const waiting = [
      yield* Effect.forkChild(look.pipe(waitUntil("a fourth look", ({ looks: count }) => count === 4))),
      yield* Effect.forkChild(Effect.never.pipe(waitFor("a letter"))),
    ];
    yield* Deferred.await(counted);
    yield* Effect.yieldNow;
    expect(endWaits()?.message).toBe('Never came: a fourth look; last seen: {"looks":3}\nNever came: a letter');
    const exits = yield* Effect.forEach(waiting, Fiber.await);
    expect(exits.map(Exit.isFailure)).toEqual([true, true]);
    expect(endWaits()).toBeUndefined();
  }),
);

it.effect("still says it when who waited was interrupted, as a test is whose time is over", () =>
  Effect.gen(function* () {
    const waiting = yield* Effect.forkChild(Effect.never.pipe(waitFor("a letter")));
    yield* Effect.yieldNow;
    yield* Fiber.interrupt(waiting);
    expect(endWaits()?.message).toBe("Never came: a letter");
  }),
);

it.effect("has nothing to say once it came", () =>
  Effect.gen(function* () {
    expect(yield* Effect.succeed(2).pipe(waitUntil("two", (count) => count === 2))).toBe(2);
    expect(endWaits()).toBeUndefined();
  }),
);

it.effect("ends all who wait, also where what was seen cannot be shown", () =>
  Effect.gen(function* () {
    const circle: { self?: unknown } = {};
    circle.self = circle;
    const waiting = [
      yield* Effect.forkChild(Effect.never.pipe(waitFor("a circle", () => circle))),
      yield* Effect.forkChild(Effect.never.pipe(waitFor("a symbol", () => Symbol("sign")))),
      yield* Effect.forkChild(Effect.never.pipe(waitFor("a letter"))),
    ];
    yield* Effect.yieldNow;
    expect(endWaits()?.message.split("\n")).toEqual([
      "Never came: a circle; last seen: something that cannot be shown",
      "Never came: a symbol; last seen: something that cannot be shown",
      "Never came: a letter",
    ]);
    const exits = yield* Effect.forEach(waiting, Fiber.await);
    expect(exits.map(Exit.isFailure)).toEqual([true, true, true]);
  }),
);

it.effect("looks for a while whether something stays so, and says at once when it does not", () =>
  Effect.gen(function* () {
    let looks = 0;
    const look = Effect.sync(() => (looks += 1));
    expect(yield* look.pipe(stays((count) => count < 3))).toBe(3);
    expect(looks).toBe(3);
    looks = 0;
    expect(yield* look.pipe(stays(() => true))).toBeGreaterThan(3);
  }),
);
