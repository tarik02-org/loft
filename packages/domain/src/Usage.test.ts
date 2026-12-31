import { expect, it } from "@effect/vitest";

import { addSpent, addUsed, NOTHING_SPENT, spentOf } from "./Usage.ts";

const used = (input: number, cost: number | null) => ({ input, output: 1, cacheRead: 2, cacheWrite: 3, cost });

it("adds up what each model used, whose cost is unknown once a part of it is", () => {
  const all = addUsed(addUsed({ a: used(10, 1), b: used(5, 2) }, { a: used(20, 0.5), c: used(1, null) }), {
    b: used(5, null),
  });
  expect(all).toEqual({
    a: { input: 30, output: 2, cacheRead: 4, cacheWrite: 6, cost: 1.5 },
    b: { input: 10, output: 2, cacheRead: 4, cacheWrite: 6, cost: null },
    c: used(1, null),
  });
});

it("says what is known of a cost, and how many tokens that leaves out", () => {
  const mixed = spentOf({ a: used(10, 1), b: used(4, null) });
  expect(mixed).toEqual({ input: 14, output: 2, cacheRead: 4, cacheWrite: 6, cost: 1, unpriced: 10 });
  expect(addSpent(mixed, spentOf({ a: used(1, 2) }))).toMatchObject({ input: 15, cost: 3, unpriced: 10 });
});

it("does not say of an unknown cost that it is nothing", () => {
  expect(spentOf({})).toEqual(NOTHING_SPENT);
  expect(addSpent(NOTHING_SPENT, spentOf({ b: used(4, null) }))).toMatchObject({ cost: null, unpriced: 10 });
  expect(spentOf({ free: used(4, 0) })).toMatchObject({ cost: 0, unpriced: 0 });
});
