import { EVENT_WAKES_PER_HOUR, EVENT_WAKES_PER_MINUTE } from "@loft/domain/Settings";
import { expect, it } from "vite-plus/test";

import { allowedFrom, HOUR } from "./wakeLimits.ts";

const LIMITS = { perMinute: EVENT_WAKES_PER_MINUTE, perHour: EVENT_WAKES_PER_HOUR };
const START = 1_800_000_000_000;

it("has a thread that something always waits for woken 120 times in any hour, and 10 times in any minute", () => {
  const times: Array<number> = [];
  // Whatever wakes it is there at once again, as with two threads that wake each other.
  for (let now = START; now < START + 3 * HOUR; now = Math.max(now, allowedFrom(times.toReversed(), LIMITS))) {
    times.push(now);
  }
  const within = (length: number) =>
    Math.max(...times.map((from) => times.filter((at) => at >= from && at < from + length).length));
  expect([within(60_000), within(HOUR)]).toEqual([10, 120]);
  expect(times).toHaveLength(360);
});

it("holds nothing back that comes seldom", () => {
  expect(allowedFrom([], LIMITS)).toBeLessThanOrEqual(0);
  expect(allowedFrom([START], LIMITS)).toBeLessThan(START);
  expect(allowedFrom([START], { perMinute: 1, perHour: 5 })).toBe(START + 60_000);
  expect(allowedFrom([START + 2, START + 1, START], { perMinute: 10, perHour: 3 })).toBe(START + HOUR);
});
