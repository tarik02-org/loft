import { afterEach, expect, it, vi } from "vite-plus/test";

import { holdZoom } from "../src/host/zoom.ts";

/** Whether the page would become larger by a pinch, as Safari asks it. */
const zooms = () => document.body.dispatchEvent(new Event("gesturestart", { bubbles: true, cancelable: true }));

afterEach(() => {
  vi.unstubAllGlobals();
});

it("holds a pinch on an iPhone and an iPad, and leaves it to Safari on a Mac", () => {
  vi.stubGlobal("CSS", { supports: () => false });
  holdZoom();
  expect(zooms()).toBe(true);
  vi.stubGlobal("CSS", { supports: (property: string) => property === "-webkit-touch-callout" });
  holdZoom();
  expect(zooms()).toBe(false);
});
