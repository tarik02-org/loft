import { expect, it } from "vite-plus/test";

import { beginOf, endOf, isWithin, withChanges } from "./paging.ts";

const SIZE = { turns: 2, items: 10 };
/** Items at these positions, where something is said at some of them. */
const itemsAt = (positions: ReadonlyArray<number>, said: ReadonlyArray<number> = []) =>
  positions.map((position) => ({ position, isBreak: said.includes(position), size: 1 }));
const from = (first: number, count: number) => Array.from({ length: count }, (_, index) => first + index);

/** The same, the last one first and with so much in each. */
const behind = (sizes: ReadonlyArray<number>, turns: ReadonlyArray<number>) => ({
  items: sizes.map((size, index) => ({ position: 20 - index, isBreak: false, size })),
  turns,
});

it("ends a page by how much is in it too, before a turn that would not be whole", () => {
  const size = { ...SIZE, size: 100 };
  expect(beginOf(behind([30, 30, 30, 30, 30], [19, 17]), size)).toBe(18);
  expect(beginOf(behind([30, 30, 30], [18]), size)).toBe(0);
});

it("has one that is larger than a page all the same, and nothing else with it", () => {
  const size = { ...SIZE, size: 100 };
  expect(beginOf(behind([500, 10, 10], [10]), size)).toBe(19);
  expect(beginOf(behind([500], [20]), size)).toBe(0);
});

it("ends a page behind one that is larger than it, also where that is something said", () => {
  const large = { position: 5, isBreak: true, size: 500 };
  const items = [large, ...itemsAt(from(6, 4), [7])];
  expect(endOf({ items, turns: [5] }, { ...SIZE, size: 100 })).toEqual({ upTo: 5, goesOn: true });
});

it("counts what turns have changed in files, and leaves the one whole that a page begins with", () => {
  const size = { ...SIZE, size: 100 };
  const items = itemsAt(from(1, 6)).toReversed();
  const turns = [
    { first: 4, size: 5000 },
    { first: 1, size: 5000 },
  ];
  expect(beginOf(withChanges(items, turns), size)).toBe(3);
  expect(isWithin(withChanges(items, turns), size)).toBe(false);
  expect(isWithin(withChanges(items, [{ first: 4, size: 5000 }]), size)).toBe(true);
  // From the other end, in the middle of a turn that is not among them.
  expect(endOf(withChanges(itemsAt(from(2, 5)), [{ first: 4, size: 5000 }]), size)?.upTo).toBe(3);
});

it("knows what is more than a page by its number, its turns or how much is in it", () => {
  const size = { ...SIZE, size: 100 };
  expect(isWithin(behind([10, 10], [20, 19]), size)).toBe(true);
  expect(isWithin(behind([60, 60], [20]), size)).toBe(false);
  expect(isWithin(behind([1, 1, 1], [20, 19, 18]), size)).toBe(false);
  expect(
    isWithin(
      behind(
        from(1, 11).map(() => 1),
        [20],
      ),
      size,
    ),
  ).toBe(false);
});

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
