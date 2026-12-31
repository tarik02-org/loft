import { expect, it } from "vite-plus/test";

import { softly } from "#/motion/softly.ts";

/** Where it is by the parts of the way that a browser is told, at each of them. */
const partsOf = (way: number, speed?: number) => {
  const { easing } = softly(way, speed);
  return easing
    .slice("linear(".length, -1)
    .split(", ")
    .map((part) => way * Number(part));
};
const stepsOf = (parts: ReadonlyArray<number>) => parts.slice(1).map((part, index) => part - (parts[index] ?? 0));

it("begins and ends softly, and never goes too far or back", () => {
  const parts = partsOf(100);
  expect([parts[0], parts.at(-1)]).toEqual([0, 100]);
  const steps = stepsOf(parts);
  expect(Math.min(...steps)).toBeGreaterThanOrEqual(0);
  // In a fiftieth of a second.
  expect(Math.max(...steps)).toBeLessThan(9);
  expect(steps[0]).toBeLessThan(3);
  expect(steps.at(-1)).toBeLessThan(1);
});

it("goes on as fast as it goes already, when more comes on its way", () => {
  const first = softly(60);
  const speed = first.speedAt(100);
  expect(speed).toBeGreaterThan(100);
  const next = softly(120, speed);
  expect(next.speedAt(0)).toBeCloseTo(speed);
  const [fromRest = 0] = stepsOf(partsOf(120));
  const [already = 0] = stepsOf(partsOf(120, speed));
  expect(already).toBeGreaterThan(fromRest);
  expect(already).toBeGreaterThan(speed / 50);
});

it.each([
  [60, 5000],
  [60, -300],
  [-60, 300],
  [0, 300],
])("comes to its place from %i pixels away at a speed of %i without going too far", (way, speed) => {
  const parts = partsOf(way, speed);
  expect(Math.max(...parts.map(Math.abs))).toBeLessThanOrEqual(Math.abs(way));
  expect(softly(way, speed).speedAt(600)).toBe(0);
});
