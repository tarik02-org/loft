import { expect, it } from "vite-plus/test";

import { placeOf } from "#/components/cards/cardPlace.ts";

const PAGE = { width: 1200, height: 800 };
const LIST = { left: 0, right: 280, top: 0, bottom: 800 };
const row = (top: number) => ({ left: 8, right: 272, top, bottom: top + 30 });
const SIZES = { width: 350, height: 150, facts: 200 };

it("stands beside the list at the height of the row, and all facts come below", () => {
  expect(placeOf(row(100), LIST, SIZES, PAGE)).toEqual({ left: 286, edge: 99, isUp: false });
});

it("keeps what is pressed where it is as the facts come above that", () => {
  const folded = placeOf(row(600), LIST, { ...SIZES, facts: 0 }, PAGE);
  const place = placeOf(row(600), LIST, SIZES, PAGE);
  expect(place).toEqual({ left: 286, edge: 749, isUp: true });
  expect(place?.edge).toBe((folded?.edge ?? 0) + SIZES.height);
});

it("stays on the page beside the last rows", () => {
  expect(placeOf(row(790), LIST, { ...SIZES, facts: 0 }, PAGE)).toEqual({ left: 286, edge: 642, isUp: false });
});

it("stands at the other side of a list where there is more room, and nowhere without any", () => {
  expect(placeOf(row(100), { ...LIST, left: 500, right: 1100 }, SIZES, PAGE)?.left).toBe(144);
  expect(placeOf(row(100), { ...LIST, left: 200, right: 1000 }, SIZES, PAGE)).toBeUndefined();
});

it("stands below something in a text, or above it", () => {
  const word = { left: 1000, right: 1060, top: 100, bottom: 120 };
  expect(placeOf(word, undefined, SIZES, PAGE)).toEqual({ left: 842, edge: 126, isUp: false });
  expect(placeOf({ ...word, top: 700, bottom: 720 }, undefined, SIZES, PAGE)).toMatchObject({ edge: 694, isUp: true });
});
