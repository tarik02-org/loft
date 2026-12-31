import { expect, it } from "vite-plus/test";

import { liftAbove } from "../src/host/keyBar.ts";

// As an iPad with a keyboard measured it, with Loft on its home screen.
const PAGE = { clientWidth: 1194, clientHeight: 802 };
const BAR = { height: 733.5, offsetTop: 0 };
const FIELD = { left: 320, right: 814, bottom: 790 };

it("lifts a field by as much as it reaches into the bar", () => {
  expect(liftAbove(FIELD, BAR, PAGE)).toBe(56.5);
  expect(liftAbove({ ...FIELD, bottom: 733.5 }, BAR, PAGE)).toBe(0);
  expect(liftAbove({ ...FIELD, bottom: 400 }, BAR, PAGE)).toBe(0);
});

it("leaves a field that is beside the bar", () => {
  expect(liftAbove({ ...FIELD, left: 0, right: 390 }, BAR, PAGE)).toBe(0);
  expect(liftAbove({ ...FIELD, left: 810, right: 1190 }, BAR, PAGE)).toBe(0);
  expect(liftAbove({ ...FIELD, left: 0, right: 440 }, BAR, PAGE)).toBe(56.5);
});

it("lifts nothing without a bar, nor above a keyboard on the screen", () => {
  expect(liftAbove(FIELD, { height: 802, offsetTop: 0 }, PAGE)).toBe(0);
  expect(liftAbove(FIELD, { height: 400, offsetTop: 0 }, PAGE)).toBe(0);
});
