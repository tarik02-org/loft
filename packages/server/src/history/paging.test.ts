import { expect, it } from "vite-plus/test";

import { endOf } from "./paging.ts";

const SIZE = { turns: 2, items: 10 };
/** Items at these positions, where something is said at some of them. */
const itemsAt = (positions: ReadonlyArray<number>, said: ReadonlyArray<number> = []) =>
  positions.map((position) => ({ position, isBreak: said.includes(position) }));
const from = (first: number, count: number) => Array.from({ length: count }, (_, index) => first + index);

it("ends a page that has all there is nowhere", () => {
  expect(endOf({ items: itemsAt(from(5, 10)), turns: [5, 9] }, SIZE)).toBeUndefined();
});

it("ends a page before a turn begins, with no more turns than it may have", () => {
  expect(endOf({ items: itemsAt(from(5, 9)), turns: [5, 8, 11] }, SIZE)?.upTo).toBe(10);
  // It begins in the middle of a turn, which it has to the end.
  expect(endOf({ items: itemsAt(from(5, 9)), turns: [7, 9, 11] }, SIZE)?.upTo).toBe(10);
});

it("ends it before a turn that would not be whole", () => {
  expect(endOf({ items: itemsAt(from(5, 11)), turns: [5, 9] }, SIZE)?.upTo).toBe(8);
  expect(endOf({ items: itemsAt(from(5, 11)), turns: [5, 15] }, SIZE)?.upTo).toBe(14);
});

it("cuts a turn that is longer than a page before something that is said, if that is near its end", () => {
  expect(endOf({ items: itemsAt(from(5, 11), [6, 13]), turns: [5] }, SIZE)?.upTo).toBe(12);
  expect(endOf({ items: itemsAt(from(5, 11), [6]), turns: [5] }, SIZE)?.upTo).toBe(14);
});

it("says whether the last turn goes on behind it", () => {
  expect(endOf({ items: itemsAt(from(5, 11)), turns: [5, 9] }, SIZE)?.goesOn).toBe(false);
  expect(endOf({ items: itemsAt(from(5, 11)), turns: [5] }, SIZE)?.goesOn).toBe(true);
});

it("goes by the items that there are, as positions have gaps", () => {
  expect(endOf({ items: itemsAt([5, 6, 7, 40, 41, 42]), turns: [5, 7, 40] }, SIZE)?.upTo).toBe(7);
});
