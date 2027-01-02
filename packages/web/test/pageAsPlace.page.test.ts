import { HOST } from "./page.ts";
import { afterwards } from "./draw.ts";

import { afterEach, expect, it, vi } from "vite-plus/test";

import { makePage } from "../src/connection/page.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

it("says whether it can be seen, at once and each time that this changes, whatever has the focus", () => {
  const state = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  const told: Array<boolean> = [];
  afterwards(
    makePage().followSight((isSeen) => {
      told.push(isSeen);
    }),
  );
  window.dispatchEvent(new Event("blur"));
  state.mockReturnValue("hidden");
  document.dispatchEvent(new Event("visibilitychange"));
  state.mockReturnValue("visible");
  document.dispatchEvent(new Event("visibilitychange"));
  expect(told).toEqual([true, false, true]);
});

it("says where the server is, and whether there is a network, at once and each time that this changes", () => {
  const page = makePage();
  expect(page.address).toBe(`http://${HOST}`);
  const isOnline = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  const told: Array<boolean> = [];
  const stop = page.followNetwork((now) => {
    told.push(now);
  });
  afterwards(stop);
  expect(told).toEqual([false]);
  isOnline.mockReturnValue(true);
  window.dispatchEvent(new Event("online"));
  isOnline.mockReturnValue(false);
  window.dispatchEvent(new Event("offline"));
  expect(told).toEqual([false, true, false]);
  stop();
  window.dispatchEvent(new Event("online"));
  expect(told).toHaveLength(3);
});
