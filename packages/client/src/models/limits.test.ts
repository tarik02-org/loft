import { expect, it } from "vite-plus/test";

import { failureIn } from "#/timeline/failure.ts";
import { isWorthSnoozing, resetWords } from "#/models/limits.ts";
import { wakeTime } from "@loft/utils/wallClock";
import { turnOf } from "#/testing/turns.ts";

const NOW = new Date(2026, 11, 25, 12).getTime();
const HOUR = 3_600_000;

it("knows a limit by what the provider said, whichever engine told it", () => {
  const limit = { resetsAt: NOW };
  const asked = { position: 1, createdAt: 0, content: { _tag: "User", text: "go" } } as const;
  const answer = { _tag: "Assistant", text: "", thinking: "", toolCalls: [], error: "429" } as const;
  const last = (content: typeof answer | { readonly _tag: "Failure"; readonly text: string }, more = {}) =>
    failureIn([turnOf([asked, { position: 2, createdAt: 0, content: { ...content, ...more } }])])?.limit;
  expect(last(answer, { limit })).toEqual(limit);
  expect(last({ _tag: "Failure", text: "The limit is reached" }, { limit })).toEqual(limit);
  expect(last(answer)).toBeUndefined();
});

it("says when a limit is reset, and when it was", () => {
  expect(resetWords(NOW + 3 * HOUR, NOW)).toBe(`Resets ${wakeTime(NOW + 3 * HOUR, NOW)}`);
  expect(resetWords(NOW - HOUR, NOW)).toBe(`Reset ${wakeTime(NOW - HOUR, NOW)}`);
  // The day of the week would be taken for that of this week.
  const long = new Date(2026, 10, 25, 9).getTime();
  expect(wakeTime(long, NOW)).toMatch(/25/);
});

it("offers to put a project away only for a time that is worth it", () => {
  expect(isWorthSnoozing(NOW + HOUR, NOW)).toBe(true);
  expect(isWorthSnoozing(NOW + 30_000, NOW)).toBe(false);
  expect(isWorthSnoozing(NOW - HOUR, NOW)).toBe(false);
});
