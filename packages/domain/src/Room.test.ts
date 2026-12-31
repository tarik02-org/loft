import { expect, it } from "@effect/vitest";

import { marksOf, USUAL_ROOM } from "./Room.ts";

const GB = 1024 ** 3;
const marksIn = (size: number, said = {}) => {
  const { below, until } = marksOf({ ...USUAL_ROOM, ...said }, size * GB);
  return [below / GB, until / GB];
};

it("keeps room for a large sandbox, and not all of a small disk", () => {
  expect([64, 100, 500, 1300, 8000].map((size) => marksIn(size))).toEqual([
    [13, 20],
    [20, 30],
    [25, 38],
    [50, 75],
    [50, 75],
  ]);
});

it("goes by what a person has said, and never stops before it began", () => {
  expect(marksIn(1300, { belowGb: 100 })).toEqual([100, 150]);
  expect(marksIn(1300, { belowGb: 100, untilGb: 120 })).toEqual([100, 120]);
  // It would begin again with each byte otherwise.
  expect(marksIn(1300, { untilGb: 30 })).toEqual([50, 75]);
});
