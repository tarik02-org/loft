import { expect, it } from "vite-plus/test";

import { anchorAt, END, isSameAnchor, scrollTopOf } from "./anchor.ts";
import type { Place, RowAnchor, Rows } from "./anchor.ts";

type Heights = ReadonlyArray<readonly [id: string, height: number, parts?: ReadonlyArray<number>]>;

/** Rows one below the other, some of them made of blocks. */
function rowsOf(heights: Heights, width = 800): Rows & { readonly measured: () => number } {
  let measured = 0;
  const places: Array<Place> = [];
  for (const [, height] of heights) {
    const last = places.at(-1);
    places.push({ top: last === undefined ? 0 : last.top + last.height, height });
  }
  return {
    count: heights.length,
    width,
    idAt: (index) => heights[index]?.[0] ?? "",
    indexOf: (id) => {
      const index = heights.findIndex(([one]) => one === id);
      return index === -1 ? undefined : index;
    },
    placeAt: (index) => {
      measured += 1;
      return places[index];
    },
    partsAt: (index) => {
      let top = places[index]?.top ?? 0;
      return (heights[index]?.[2] ?? []).map((height) => {
        const place = { top, height };
        top += height;
        return () => place;
      });
    },
    measured: () => measured,
  };
}
const held = (rows: Rows, scrollTop: number): RowAnchor => {
  const anchor = anchorAt(rows, scrollTop);
  if (anchor === undefined) {
    throw new Error("There are no rows");
  }
  return anchor;
};

const FIVE: Heights = [
  ["a", 100],
  ["b", 100],
  ["c", 100],
  ["d", 100],
  ["e", 100],
];

it("holds the first row in sight, however much comes, goes or grows above it", () => {
  const anchor = held(rowsOf(FIVE), 230);
  expect(anchor).toMatchObject({ id: "c", offset: -30 });
  expect(scrollTopOf(anchor, rowsOf(FIVE))).toBe(230);
  expect(scrollTopOf(anchor, rowsOf([["new", 1000], ...FIVE]))).toBe(1230);
  expect(scrollTopOf(anchor, rowsOf([["a", 5], ...FIVE.slice(1)]))).toBe(135);
  // Its own end grows, as an answer that is being written does.
  expect(scrollTopOf(anchor, rowsOf([...FIVE.slice(0, 2), ["c", 900]]))).toBe(230);
});

it("goes to the nearest row when that one is gone", () => {
  const anchor = held(rowsOf(FIVE), 230);
  const without = (...ids: ReadonlyArray<string>) => rowsOf(FIVE.filter(([id]) => !ids.includes(id)));
  // The next one begins where it was.
  expect(scrollTopOf(anchor, without("c"))).toBe(200);
  // After the one before it.
  expect(scrollTopOf(anchor, without("c", "d", "e"))).toBe(200);
  expect(scrollTopOf(anchor, without("b", "c", "d"))).toBe(100);
  // None of those it knew: as many rows down.
  expect(
    scrollTopOf(
      anchor,
      rowsOf([
        ["x", 10],
        ["y", 10],
        ["z", 10],
        ["w", 10],
      ]),
    ),
  ).toBe(20);
  expect(scrollTopOf(anchor, rowsOf([["x", 10]]))).toBe(0);
  expect(scrollTopOf(anchor, rowsOf([]))).toBeUndefined();
  expect(anchorAt(rowsOf([]), 0)).toBeUndefined();
});

it("has what is next to one that is gone where that began, if it is held further down", () => {
  const anchor = anchorAt(rowsOf(FIVE), 50, 210);
  expect(anchor).toMatchObject({ id: "c", offset: 150 });
  const scrolled = (ids: string) => anchor && scrollTopOf(anchor, rowsOf(FIVE.filter(([id]) => ids.includes(id))));
  expect([scrolled("abde"), scrolled("ab")]).toEqual([50, 50]);
});

it("holds a paragraph of a long row, and as much of it when lines break elsewhere", () => {
  const anchor = held(
    rowsOf([
      ["a", 100],
      ["long", 600, [100, 300, 200]],
    ]),
    350,
  );
  // 150 of the 300 pixels of its second paragraph are above.
  expect(anchor).toMatchObject({ id: "long", part: 1, offset: -150, height: 300 });
  const narrow = rowsOf(
    [
      ["a", 180],
      ["long", 1200, [200, 600, 400]],
    ],
    400,
  );
  expect(scrollTopOf(anchor, narrow)).toBe(180 + 200 + 300);
  // In the same width it is something in it that is not loaded yet.
  const loading = rowsOf([
    ["a", 100],
    ["long", 320, [100, 20, 200]],
  ]);
  expect(scrollTopOf(anchor, loading)).toBe(100 + 100 + 150);
});

it("takes the next row between two, the last one below all, and a row that begins at the edge", () => {
  const gaps: Rows = {
    ...rowsOf(FIVE),
    placeAt: (index) => ({ top: index * 100 + 20, height: 80 }),
    partsAt: () => [],
  };
  expect(held(gaps, 110)).toMatchObject({ id: "b", offset: 10 });
  expect(held(gaps, 5)).toMatchObject({ id: "a", offset: 15 });
  expect(held(gaps, 9000)).toMatchObject({ id: "e" });
  expect(held(rowsOf(FIVE), 200)).toMatchObject({ id: "c", offset: 0 });
});

it("measures few of many rows", () => {
  const many = rowsOf(Array.from({ length: 10_000 }, (_, index) => [String(index), 10] as const));
  expect(held(many, 54_321)).toMatchObject({ id: "5432" });
  expect(many.measured()).toBeLessThan(30);
});

it("tells the same place from another", () => {
  const rows = rowsOf(FIVE);
  expect(isSameAnchor(held(rows, 230), held(rows, 230.4))).toBe(true);
  expect(isSameAnchor(held(rows, 230), held(rows, 232))).toBe(false);
  expect(isSameAnchor(held(rows, 230), held(rows, 130))).toBe(false);
  expect(isSameAnchor(END, END)).toBe(true);
  expect(isSameAnchor(END, held(rows, 230))).toBe(false);
  expect(isSameAnchor(undefined, END)).toBe(false);
});
