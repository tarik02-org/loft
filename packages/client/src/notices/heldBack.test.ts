import { expect, it } from "vite-plus/test";

import { makeWorthSaying, raised } from "./heldBack.ts";

it("lets a thread be woken ten times as often, as far as that can be said", () => {
  expect(raised({ perMinute: 10, perHour: 120 })).toEqual({ eventWakesPerMinute: 100, eventWakesPerHour: 1000 });
  expect(raised({ perMinute: 1000, perHour: 1000 })).toBeUndefined();
  expect(raised({ perMinute: 5, perHour: 120 }, { minute: true, hour: false })).toEqual({ eventWakesPerHour: 1000 });
  expect(raised({ perMinute: 5, perHour: 120 }, { minute: true, hour: true })).toBeUndefined();
});

it("says nothing of what goes on in a few seconds, and what it said until it does", () => {
  const isWorthSaying = makeWorthSaying();
  expect(isWorthSaying(undefined, 0)).toBe(false);
  expect(isWorthSaying(9000, 0)).toBe(false);
  expect(isWorthSaying(60_000, 0)).toBe(true);
  expect(isWorthSaying(60_000, 55_000)).toBe(true);
  expect(isWorthSaying(60_000, 60_000)).toBe(false);
  // The next one is another.
  expect(isWorthSaying(65_000, 60_000)).toBe(false);
});
