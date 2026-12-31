import { WIDE } from "./page.ts";
import { afterwards } from "./draw.ts";

import { afterEach, expect, it, vi } from "vite-plus/test";

import { onLeaving } from "../src/connection/leaving.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

it("saves as the page goes, and as it is hidden, after which a phone may close it without a word", () => {
  expect(window.innerWidth).toBe(WIDE.width);
  let times = 0;
  const stop = onLeaving(() => {
    times += 1;
  });
  afterwards(stop);
  window.dispatchEvent(new Event("pagehide"));
  expect(times).toBe(1);
  const state = vi.spyOn(document, "visibilityState", "get");
  state.mockReturnValue("visible");
  document.dispatchEvent(new Event("visibilitychange"));
  expect(times).toBe(1);
  state.mockReturnValue("hidden");
  document.dispatchEvent(new Event("visibilitychange"));
  expect(times).toBe(2);
  stop();
  window.dispatchEvent(new Event("pagehide"));
  expect(times).toBe(2);
});
