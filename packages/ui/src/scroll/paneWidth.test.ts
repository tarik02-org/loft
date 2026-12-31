import { expect, it } from "vite-plus/test";

import { mostOf, paneWidth, widthByKey } from "./paneWidth.ts";

const limits = { usual: 256, least: 160, room: 1000 };

it("is as wide as usual until somebody drags it, and less where there is little room", () => {
  expect(paneWidth(null, limits)).toBe(256);
  expect(paneWidth(null, { ...limits, room: 500 })).toBe(200);
  expect(paneWidth(null, { ...limits, room: 300 })).toBe(160);
});

it("is as wide as it was dragged, within its limits", () => {
  expect(paneWidth(420, limits)).toBe(420);
  expect(paneWidth(40, limits)).toBe(160);
  expect(paneWidth(900, limits)).toBe(600);
});

it("comes back to what was chosen once there is room again", () => {
  expect(paneWidth(500, { ...limits, room: 600 })).toBe(360);
  expect(paneWidth(500, limits)).toBe(500);
});

const press = (key: string, more: { readonly side?: "end"; readonly shiftKey?: true } = {}) =>
  widthByKey({ key, shiftKey: more.shiftKey ?? false }, 300, more.side ?? "start", limits);

it("moves its border the way of the arrow, on either side", () => {
  expect(press("ArrowRight")).toBeGreaterThan(300);
  expect(press("ArrowRight", { side: "end" })).toBeLessThan(300);
  expect(press("ArrowLeft", { side: "end" })).toBeGreaterThan(300);
  expect(press("ArrowRight", { shiftKey: true })).toBeGreaterThan(press("ArrowRight") ?? 0);
});

it("goes to its ends, back to the usual, and leaves other keys alone", () => {
  expect(press("Home")).toBe(160);
  expect(press("End")).toBe(mostOf(limits));
  expect(press("Enter")).toBeNull();
  expect(press("ArrowUp")).toBeUndefined();
});
