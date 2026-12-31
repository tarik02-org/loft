import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Latch from "effect/Latch";
import * as TestClock from "effect/testing/TestClock";
import { expect, it } from "@effect/vitest";

import { watchSilence } from "./commandSilence.ts";

const SECOND = 1000;
const MINUTE = 60_000;

interface Watched {
  readonly isNew?: boolean;
  /** When it printed last before anybody looked, if that is known. */
  readonly before: number | undefined;
  /** Whether it asks something from then on. */
  readonly asksAt?: number;
}

/** A command that prints at these times. Answers when it was told that it is silent, and since when. */
const watched = ({ isNew = true, before, asksAt }: Watched, prints: ReadonlyArray<number>, until: number) =>
  Effect.gen(function* () {
    const START = 100 * MINUTE;
    yield* TestClock.setTime(START);
    const news = yield* Latch.make();
    const told: Array<{ readonly at: number; readonly since: number; readonly asks?: true }> = [];
    let printedAt = before === undefined ? undefined : START + before;
    yield* Effect.forkScoped(
      watchSilence({
        isNew,
        reached: Effect.void,
        news,
        printedAt: Effect.sync(() => printedAt),
        asks: Effect.sync(() => (printedAt === START + (asksAt ?? Infinity) ? {} : undefined)),
        silent: (since, question) =>
          Effect.andThen(
            Effect.map(
              Clock.currentTimeMillis,
              (at) =>
                void told.push({
                  at: at - START,
                  since: since - START,
                  ...(question === undefined ? {} : { asks: true }),
                }),
            ),
            news.await,
          ),
      }),
      { startImmediately: true },
    );
    for (const at of prints) {
      yield* TestClock.setTime(START + at);
      printedAt = START + at;
      yield* news.open;
      yield* Effect.yieldNow;
    }
    yield* TestClock.setTime(START + until);
    return told;
  }).pipe(Effect.scoped, Effect.provide(TestClock.layer()));

it.live("tells once a command has printed nothing for ten minutes, and not before", () =>
  Effect.gen(function* () {
    expect(yield* watched({ before: 0 }, [], 10 * MINUTE - 1)).toEqual([]);
    expect(yield* watched({ before: 0 }, [], 60 * MINUTE)).toEqual([{ at: 10 * MINUTE, since: 0 }]);
  }),
);

it.live("tells of a question within seconds, and of a long silence after it was answered", () =>
  Effect.gen(function* () {
    expect(yield* watched({ before: 0, asksAt: 0 }, [], 14 * SECOND)).toEqual([]);
    const asked = { at: 15 * SECOND, since: 0, asks: true };
    expect(yield* watched({ before: 0, asksAt: 0 }, [], 60 * MINUTE)).toEqual([asked]);
    expect(yield* watched({ before: 0, asksAt: 0 }, [MINUTE], 60 * MINUTE)).toEqual([
      asked,
      { at: 11 * MINUTE, since: MINUTE },
    ]);
    // It has printed much else before.
    expect(yield* watched({ before: 0, asksAt: 5 * MINUTE }, [MINUTE, 5 * MINUTE], 60 * MINUTE)).toEqual([
      { at: 5 * MINUTE + 15 * SECOND, since: 5 * MINUTE, asks: true },
    ]);
  }),
);

it.live("tells anew of a question that still stands after a restart", () =>
  Effect.gen(function* () {
    expect(yield* watched({ isNew: false, before: -5 * MINUTE, asksAt: -5 * MINUTE }, [], MINUTE)).toEqual([
      { at: 2 * SECOND, since: -5 * MINUTE, asks: true },
    ]);
  }),
);

it.live("looks for no question while a command prints, and once in each silence", () =>
  Effect.gen(function* () {
    let looks = 0;
    const news = yield* Latch.make();
    let printedAt = 0;
    yield* Effect.forkScoped(
      watchSilence({
        isNew: true,
        reached: Effect.void,
        news,
        printedAt: Effect.sync(() => printedAt),
        asks: Effect.sync(() => {
          looks += 1;
          return undefined;
        }),
        silent: () => news.await,
      }),
      { startImmediately: true },
    );
    yield* Effect.forEach(
      Array.from({ length: 60 }, (_, index) => (index + 1) * SECOND),
      Effect.fnUntraced(function* (at) {
        yield* TestClock.setTime(at);
        printedAt = at;
        yield* news.open;
        yield* Effect.yieldNow;
      }),
      { discard: true },
    );
    const during = looks;
    yield* TestClock.setTime(9 * MINUTE);
    expect([during, looks]).toEqual([0, 1]);
  }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
);

it.live("counts from what it printed last, and again after it has printed", () =>
  Effect.gen(function* () {
    expect(yield* watched({ before: 0 }, [9 * MINUTE], 18 * MINUTE)).toEqual([]);
    expect(yield* watched({ before: 0 }, [9 * MINUTE], 19 * MINUTE)).toEqual([{ at: 19 * MINUTE, since: 9 * MINUTE }]);
    expect(yield* watched({ before: 0 }, [15 * MINUTE], 40 * MINUTE)).toEqual([
      { at: 10 * MINUTE, since: 0 },
      { at: 25 * MINUTE, since: 15 * MINUTE },
    ]);
  }),
);

it.live("goes on counting over a restart, once what came meanwhile is here", () =>
  Effect.gen(function* () {
    expect(yield* watched({ isNew: false, before: -8 * MINUTE }, [], 5 * MINUTE)).toEqual([
      { at: 2 * MINUTE, since: -8 * MINUTE },
    ]);
    expect(yield* watched({ isNew: false, before: -30 * MINUTE }, [1000], 5 * MINUTE)).toEqual([]);
    // An earlier version did not keep when it printed.
    expect(yield* watched({ isNew: false, before: undefined }, [], 10 * MINUTE)).toEqual([
      { at: 10 * MINUTE, since: 0 },
    ]);
  }),
);

it.live("does not count what was before a new one could begin, as its environment woke", () =>
  Effect.gen(function* () {
    expect(yield* watched({ before: -20 * MINUTE }, [], 9 * MINUTE)).toEqual([]);
  }),
);
