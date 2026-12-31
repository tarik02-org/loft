import { expect, it } from "vite-plus/test";

import { makeJoined, pitchOf, sharedAmong, wantedOf } from "#/timeline/gapRooms.ts";
import { turnOf, userAt } from "#/testing/turns.ts";

const GAP = { after: 100, upTo: 1100 };
/** What somebody sees, with a screen more on each side. */
const SIGHT = { top: 0, bottom: 500, near: 500 };

it("reads a gap from the edge that is near, and nothing of one that is not", () => {
  expect(wantedOf(GAP, { top: -9000, bottom: 200 }, SIGHT)).toBe("end");
  expect(wantedOf(GAP, { top: 700, bottom: 9000 }, SIGHT)).toBe("beginning");
  expect(wantedOf(GAP, { top: 1200, bottom: 9000 }, SIGHT)).toBeUndefined();
  expect(wantedOf(GAP, { top: -9000, bottom: -800 }, SIGHT)).toBeUndefined();
});

it("reads around the place that somebody has scrolled to in a gap", () => {
  expect(wantedOf(GAP, { top: -4750, bottom: 5250 }, SIGHT)).toBe(600);
  expect(wantedOf(GAP, { top: -7250, bottom: 2750 }, SIGHT)).toBe(850);
});

it("takes for the height of an item what those have that are here", () => {
  const turns = [turnOf([userAt(1000)])];
  expect(pitchOf({ gaps: [{ after: 0, upTo: 800 }], turns }, 6000)).toBe(30);
});

it("has gaps give what is beside them, each by how much is in it, and none more than half of its room", () => {
  const rows = [
    { id: "small", kind: "gap", gap: { after: 0, upTo: 100 } },
    { id: "large", kind: "gap", gap: { after: 200, upTo: 500 } },
  ] as const;
  expect(sharedAmong(rows, 8000, 20)).toEqual([
    ["small", 2000],
    ["large", 6000],
  ]);
  expect(sharedAmong(rows, 6000, 20)).toEqual([
    ["small", 1500],
    ["large", 4500],
  ]);
  expect(sharedAmong(rows, 100, 20)).toEqual([
    ["small", 1000],
    ["large", 3000],
  ]);
});

it("says once which turns are whole that were here in parts", () => {
  const joined = makeJoined();
  const [part, end, other] = [
    { ...turnOf([userAt(5)]), goesOn: true } as const,
    turnOf([userAt(5)]),
    turnOf([userAt(9)]),
  ];
  expect(joined([part, other])).toEqual([]);
  const whole = [end, other];
  expect(joined(whole)).toEqual([5]);
  expect(joined(whole)).toEqual([5]);
  expect(joined([end, other])).toEqual([]);
});
