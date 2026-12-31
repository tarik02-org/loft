import type * as Thread from "@loft/domain/Thread";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import { createStore } from "zustand";

import { headOf, says, turnOf } from "#/testing/turns.ts";
import { makeRest } from "#/thread/rest.ts";
import { EMPTY } from "#/thread/threadView.ts";
import type { ThreadView } from "#/thread/threadView.ts";

const whole = (position: number): Thread.ItemHead =>
  headOf({ position, createdAt: 0, content: says("", [], `thought ${position}`) });
const brief = (position: number): Thread.ItemHead => ({
  ...headOf({ position, createdAt: 0, content: says("", [], "thought") }),
  isBrief: true,
});

/** An open thread with so many items that came in brief, and what the server is asked for of them. */
const opened = Effect.fnUntraced(function* (count: number, isThere: (position: number) => boolean = () => true) {
  const items = Array.from({ length: count }, (_, index) => brief(index + 1));
  const view = createStore<ThreadView>(() => ({ ...EMPTY, after: 0, turns: [{ ...turnOf([]), items }] }));
  const asked: Array<ReadonlyArray<number>> = [];
  const rest = makeRest(view, (positions) =>
    Effect.sync(() => {
      asked.push(positions);
      return positions.filter(isThere).map(whole);
    }),
  );
  yield* Effect.forkChild(rest.run, { startImmediately: true });
  const left = () =>
    view.getState().turns.flatMap((turn) => turn.items.filter((item) => item.isBrief).map(({ position }) => position));
  return { asked, rest, left };
});

it.effect("reads all of what is here once it is quiet, the last first", () =>
  Effect.gen(function* () {
    const { asked, left } = yield* opened(250);
    yield* TestClock.adjust("200 millis");
    expect(asked).toEqual([]);
    yield* TestClock.adjust("5 seconds");
    expect(asked[0]?.[0]).toBe(250);
    expect(Math.min(...(asked[0] ?? []))).toBe(151);
    expect(asked).toHaveLength(3);
    expect(left()).toEqual([]);
  }),
);

it.effect("begins near to where somebody is, and waits while they scroll", () =>
  Effect.gen(function* () {
    const { asked, rest } = yield* opened(1000);
    for (let step = 0; step < 10; step += 1) {
      rest.moveTo(() => 500);
      yield* TestClock.adjust("200 millis");
    }
    expect(asked).toEqual([]);
    yield* TestClock.adjust("1 second");
    expect(asked[0]?.[0]).toBe(500);
    expect(asked[0]?.every((position) => Math.abs(position - 500) <= 50)).toBe(true);
  }),
);

it.effect("leaves what is far away until somebody comes near", () =>
  Effect.gen(function* () {
    const { rest, left } = yield* opened(3000);
    yield* TestClock.adjust("1 minute");
    expect(left().at(-1)).toBe(1999);
    rest.moveTo(() => 1);
    yield* TestClock.adjust("1 minute");
    expect(left()).toEqual(Array.from({ length: 998 }, (_, index) => index + 1002));
  }),
);

it.effect("reads at once what somebody opens, and nothing else with it", () =>
  Effect.gen(function* () {
    const { asked, rest, left } = yield* opened(1000);
    rest.want(7);
    rest.want(8);
    yield* TestClock.adjust("10 millis");
    expect(asked).toEqual([[7, 8]]);
    expect(left()).not.toContain(7);
  }),
);

it.effect("does not ask again for what the thread does not show any more", () =>
  Effect.gen(function* () {
    const { asked } = yield* opened(3, (position) => position !== 2);
    yield* TestClock.adjust("1 minute");
    expect(asked).toEqual([[3, 2, 1]]);
  }),
);
