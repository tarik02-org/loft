import { expect, it } from "vite-plus/test";

import { COMES, makeComing, makePace, makeSteps, makeWords } from "./pace.ts";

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

it("shows at once what came while nobody saw the page", () => {
  const pace = makePace(0, 0);
  pace.came(100, 100);
  expect(pace.shownAt(1000)).toBe(100);
  pace.came(9000, 80_000);
  expect(pace.shownAt(80_001)).toBe(9000);
  // And goes on evenly from there.
  pace.came(9100, 80_200);
  expect(pace.shownAt(80_210)).toBeLessThan(9100);
});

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

it("shows whole words, and the last one also where nothing more comes for a while", () => {
  const text = "At the north pier";
  const words = makeWords(0);
  const shown = Array.from({ length: text.length + 1 }, (_, length) => text.slice(0, words(text, length, 0)));
  expect([...new Set(shown)]).toEqual(["", "At", "At the", "At the north"]);
  expect(words(text, text.length, 300)).toBe(text.length);
  // It has been there, so it stays.
  expect(words(`${text}s and`, text.length, 0)).toBe(text.length);
});

it("does not wait for the end of a word where there is none", () => {
  const text = "潮".repeat(80);
  const words = makeWords(0);
  expect(words(text, 20, 0)).toBe(0);
  expect(words(text, 40, 0)).toBe(40);
});

it("takes words for new until they have come to light, and never what was there at first", () => {
  const coming = makeComing(100);
  expect(coming.cameAt(0)).toBe(100);
  for (let at = 0; at < 1000; at += 10) {
    coming.showed(100 + at / 2, at);
    const came = coming.cameAt(at);
    expect(came).toBeGreaterThanOrEqual(100);
    // As much as comes in that time, and one lot more.
    expect(100 + at / 2 - came).toBeLessThanOrEqual(COMES / 2 + 60);
    expect(came === 100 || 100 + at / 2 - came >= COMES / 2).toBe(true);
  }
  expect(coming.cameAt(1000 + COMES)).toBe(595);
});

it("has only so much on its way of an answer that comes fast", () => {
  const coming = makeComing(0);
  coming.showed(5000, 10);
  expect(coming.cameAt(10)).toBe(4680);
});

it("takes all for new of an answer that begins again", () => {
  const coming = makeComing(100);
  coming.showed(3, 10);
  expect(coming.cameAt(10)).toBe(3);
  coming.showed(20, 20);
  expect(coming.cameAt(30)).toBe(3);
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
