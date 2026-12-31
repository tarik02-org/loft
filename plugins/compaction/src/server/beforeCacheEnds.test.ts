import { ProjectId } from "@loft/domain/Project";
import { ModelId } from "@loft/domain/Model";
import { ThreadId } from "@loft/domain/Thread";
import type { Rest } from "@loft/plugin/server/Rests";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import type * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import { describe, expect, it } from "@effect/vitest";

import { FROM, WHEN } from "../Compaction.ts";
import { beforeCacheEnds } from "./beforeCacheEnds.ts";

const MINUTE = 60_000;
const THREAD: Rest["thread"] = {
  id: ThreadId.make("00000000-0000-4000-8000-000000000001"),
  projectId: ProjectId.make("00000000-0000-4000-8000-000000000002"),
  title: "Tides",
  model: ModelId.make("made/up"),
  engine: null,
  effort: null,
  state: "idle",
  unread: false,
  parent: null,
  forkedFrom: null,
  startedBy: null,
  closedAt: null,
  createdAt: 0,
  updatedAt: 0,
};
const PRICE = { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5, tiers: [] };

/** After how many minutes it is summed up, looked at each minute for more than an hour; nothing if never. */
const summedUpAfter = (
  { keptFor = 5 * MINUTE, ...rest }: Partial<Pick<Rest, "size" | "price">> & { readonly keptFor?: number },
  said: (minute: number) => Readonly<Record<string, Schema.Json>>,
) =>
  Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    let minute = 0;
    let at: number | undefined;
    const fiber = yield* Effect.forkChild(
      beforeCacheEnds({
        thread: THREAD,
        size: 200_000,
        price: PRICE,
        keptUntil: now + keptFor,
        ...rest,
        option: (name) => Effect.sync(() => said(minute)[name]),
        sumUp: Effect.sync(() => {
          at = minute;
          return true;
        }),
      }),
    );
    for (; minute < 70; minute += 1) {
      yield* TestClock.adjust(minute === 0 ? 0 : MINUTE);
    }
    yield* Fiber.interrupt(fiber);
    return at;
  });
const usual = () => ({});

describe("summing up before the cache ends", () => {
  it.effect("is done a minute before, also when that is in an hour", () =>
    Effect.gen(function* () {
      expect(yield* summedUpAfter({}, usual)).toBe(4);
      expect(yield* summedUpAfter({ keptFor: 60 * MINUTE }, usual)).toBe(59);
    }),
  );
  it.effect("is not done for a conversation that is short, or whose price nobody knows", () =>
    Effect.gen(function* () {
      expect(yield* summedUpAfter({ size: 90_000 }, usual)).toBeUndefined();
      expect(yield* summedUpAfter({ price: null }, usual)).toBeUndefined();
    }),
  );
  it.effect("goes by what is said for the thread, also by what is said while it rests", () =>
    Effect.gen(function* () {
      expect(yield* summedUpAfter({}, () => ({ [WHEN]: "never" }))).toBeUndefined();
      expect(yield* summedUpAfter({}, () => ({ [FROM]: 400_000 }))).toBeUndefined();
      expect(yield* summedUpAfter({}, (minute) => (minute < 2 ? {} : { [WHEN]: "never" }))).toBeUndefined();
    }),
  );
  it.effect("is left once the computer has slept over the end of the cache, and done if it woke before", () =>
    Effect.gen(function* () {
      const clock = yield* Clock.Clock;
      const began = clock.currentTimeMillisUnsafe();
      // A pause counts only the time in which the computer is awake.
      let slept = 0;
      const now = () => clock.currentTimeMillisUnsafe() + slept;
      const sleepy: Clock.Clock = {
        currentTimeMillisUnsafe: now,
        currentTimeMillis: Effect.sync(now),
        currentTimeNanosUnsafe: () => BigInt(now()) * 1_000_000n,
        currentTimeNanos: Effect.sync(() => BigInt(now()) * 1_000_000n),
        monotonicTimeNanosUnsafe: () => clock.monotonicTimeNanosUnsafe(),
        monotonicTimeNanos: clock.monotonicTimeNanos,
        sleep: (length) => clock.sleep(length),
      };
      const summedUp: Array<number> = [];
      const restFor = (keptFor: number) =>
        Effect.forkChild(
          beforeCacheEnds({
            thread: THREAD,
            size: 200_000,
            price: PRICE,
            keptUntil: began + keptFor,
            option: () => Effect.undefined,
            sumUp: Effect.sync(() => {
              summedUp.push(keptFor / MINUTE);
              return true;
            }),
          }).pipe(Effect.provideService(Clock.Clock, sleepy)),
        );
      yield* restFor(60 * MINUTE);
      yield* restFor(90 * MINUTE);
      yield* TestClock.adjust(10 * MINUTE);
      slept = 78 * MINUTE;
      yield* TestClock.adjust(MINUTE);
      expect(summedUp).toEqual([90]);
      yield* TestClock.adjust(120 * MINUTE);
      expect(summedUp).toEqual([90]);
    }),
  );
  it.effect("is not begun when the cache may be gone before the model reads anything", () =>
    Effect.gen(function* () {
      expect(yield* summedUpAfter({ keptFor: 10_000 }, usual)).toBeUndefined();
    }),
  );
});
