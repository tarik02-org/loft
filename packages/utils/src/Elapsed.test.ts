import * as Duration from "effect/Duration";
import { expect, it } from "vite-plus/test";

import * as Elapsed from "./Elapsed.ts";

it.each([
  ["59 seconds", "now", "just now"],
  ["1 minute", "1m", "1m ago"],
  ["59 minutes", "59m", "59m ago"],
  ["23 hours", "23h", "23h ago"],
  ["13 days", "13d", "13d ago"],
  ["14 days", "2w", "2w ago"],
] as const)("says of %s", (time, since, ago) => {
  const now = Duration.toMillis("100 days");
  const at = now - Duration.toMillis(time);
  expect([Elapsed.since(at, now), Elapsed.ago(at, now)]).toEqual([since, ago]);
});

it("says how long something took", () => {
  expect([80, 5230, 59_400, 134_000, 3_900_000].map(Elapsed.exactly)).toEqual([
    "80ms",
    "5.2s",
    "59s",
    "2m 14s",
    "1h 5m",
  ]);
});
