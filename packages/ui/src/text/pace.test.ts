import { expect, it } from "vite-plus/test";

import { makePace, makeSteps } from "./pace.ts";

const FRAME = 16;

/** Shows each frame what there is by then; `lumps` are when something comes, and how long the text is with it. */
function played(lumps: ReadonlyArray<readonly [at: number, length: number]>, until: number, first = 0) {
  const pace = makePace(first, 0);
  const frames: Array<{ readonly at: number; readonly shown: number }> = [];
  let next = 0;
  for (let now = 0; now <= until; now += FRAME) {
    for (let lump = lumps[next]; lump !== undefined && lump[0] <= now; lump = lumps[next]) {
      pace.came(lump[1], lump[0]);
      next += 1;
    }
    frames.push({ at: now, shown: pace.shownAt(now) });
  }
  return frames;
}
const every = (gap: number, size: number, count: number) =>
  Array.from({ length: count }, (_, index) => [(index + 1) * gap, (index + 1) * size] as const);
const steps = (frames: ReturnType<typeof played>) =>
  frames.slice(1).map(({ shown }, index) => shown - (frames[index]?.shown ?? 0));

it("shows lumps evenly once it knows how they come", () => {
  const frames = played(every(200, 100, 20), 4000).filter(({ at }) => at > 1000);
  // 100 letters in 200 ms are 8 in a frame.
  expect(Math.min(...steps(frames))).toBeGreaterThanOrEqual(5);
  expect(Math.max(...steps(frames))).toBeLessThanOrEqual(12);
});

it("shows everything within 300 ms, however unevenly it comes", () => {
  const lumps = [
    [50, 10],
    [60, 900],
    [100, 905],
    [150, 910],
    [200, 915],
    [900, 3000],
    [910, 3001],
    [1000, 9000],
  ] as const;
  const frames = played(lumps, 1500);
  for (const [at, length] of lumps) {
    expect(frames.find(({ shown }) => shown >= length)?.at).toBeLessThanOrEqual(at + 300);
  }
});

it("has at once what was there at first, and all after a time in which nothing was drawn", () => {
  const pace = makePace(500, 0);
  expect(pace.shownAt(0)).toBe(500);
  pace.came(800, 100);
  expect(pace.shownAt(5000)).toBe(800);
});

it("shows all of a shorter text at once, also where less of the one before was shown", () => {
  const pace = makePace(0, 0);
  pace.came(1000, 100);
  expect(pace.shownAt(130)).toBeLessThan(500);
  pace.came(500, 131);
  expect(pace.shownAt(140)).toBe(500);
});

it("begins again with a text that does", () => {
  const pace = makePace(500, 0);
  pace.came(3, 100);
  expect(pace.shownAt(100)).toBe(3);
  pace.came(20, 200);
  expect(pace.shownAt(600)).toBe(20);
});

/** At which frames there is a step in a second, on a screen with so many of them, if each takes so long to draw. */
function stepsOn(hertz: number, milliseconds: number): ReadonlyArray<number> {
  const due = makeSteps();
  return Array.from({ length: hertz }, (_, index) => (index * 1000) / hertz).filter((now) => {
    const isDue = due.isDue(now);
    if (isDue) {
      due.took(now, milliseconds);
    }
    return isDue;
  });
}

it.each([60, 75, 90, 120, 144, 175, 240])("has 60 to 90 steps in a second on a screen with %i frames", (hertz) => {
  const { length } = stepsOn(hertz, 0.3);
  expect(length).toBeGreaterThanOrEqual(60);
  expect(length).toBeLessThanOrEqual(90);
});

it("takes no more than a quarter of the time where each step takes long, and never stands still", () => {
  expect(stepsOn(175, 10).length * 10).toBeLessThanOrEqual(270);
  expect(stepsOn(175, 10).length).toBeGreaterThan(20);
  expect(stepsOn(175, 200).length).toBeGreaterThanOrEqual(9);
});

it("goes on as before after one step that took long by chance", () => {
  const due = makeSteps();
  for (let now = 0; now < 200; now += 20) {
    due.took(now, 1);
  }
  due.took(200, 40);
  expect(due.isDue(260)).toBe(true);
});
