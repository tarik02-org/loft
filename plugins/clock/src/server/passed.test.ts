import * as DateTime from "effect/DateTime";
import { expect, it } from "vite-plus/test";

import { passed } from "./passed.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const NOW = Date.UTC(2026, 11, 31, 22, 5);
const [UTC, TOKYO] = [DateTime.zoneMakeNamedUnsafe("UTC"), DateTime.zoneMakeNamedUnsafe("Asia/Tokyo")];

it("says how long an agent was quiet, and the day and time in the zone", () => {
  expect(passed(NOW - 3 * HOUR - 50 * MINUTE, NOW, UTC)).toBe(
    "3 hours passed since your last turn. It is Thursday, 2026-12-31 22:05 now, UTC.",
  );
  expect(passed(NOW - 61 * MINUTE, NOW, TOKYO)).toBe(
    "1 hour passed since your last turn. It is Friday, 2027-01-01 07:05 now, Asia/Tokyo.",
  );
  expect(passed(NOW - 47 * HOUR, NOW, UTC)).toMatch(/^47 hours /);
  expect(passed(NOW - 71 * HOUR, NOW, UTC)).toMatch(/^2 days /);
});

it("says nothing after a short break, and to an agent that has said nothing yet", () => {
  expect([passed(NOW - HOUR, NOW, UTC), passed(undefined, NOW, UTC)]).toEqual([undefined, undefined]);
});
