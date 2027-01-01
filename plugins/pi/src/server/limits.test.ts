import { expect, it } from "vite-plus/test";

import { failureOf, limitOf } from "./limits.ts";

const NOW = Date.UTC(2026, 11, 25, 12);
const MINUTE = 60_000;
const resetOf = (error: string, headers: Readonly<Record<string, string>> = {}, status = 429) => {
  const limit = limitOf(error, { status, headers, at: NOW });
  return limit === undefined ? undefined : (limit.resetsAt - NOW) / MINUTE;
};
const inSeconds = (minutes: number) => String((NOW + minutes * MINUTE) / 1000);

it.each([
  ["a moment in seconds", `429: {"type":"usage_limit_reached","resets_at":${inSeconds(90)}}`, 90],
  ["how long it lasts", '429: {"type":"usage_limit_reached","resets_in_seconds":5400}', 90],
  ["a moment in milliseconds", `429: {"metadata":{"headers":{"X-RateLimit-Reset":"${NOW + 90 * MINUTE}"}}}`, 90],
  ["a delay", '{"error":{"code":429,"details":[{"retryDelay":"90s"}]}}', 1.5],
  ["a delay within another answer", String.raw`{"error":{"message":"{\"retryDelay\": \"90s\"}"}}`, 1.5],
  ["hours in words", "429 Rate limit reached for gpt-6-sol. Please try again in 1h30m0s.", 90],
  ["minutes in words", "Please try again in 6m0s. Visit the site", 6],
  ["less than a second in words", "Please try again in 600ms.", 0.01],
])("reads when a limit is reset from what is said: %s", (_, error, minutes) => {
  expect(resetOf(error)).toBeCloseTo(minutes, 5);
});

it.each([
  ["seconds", { "retry-after": "5400" }, 90],
  ["a date", { "retry-after": "Fri, 25 Dec 2026 13:30:00 GMT" }, 90],
  ["milliseconds", { "retry-after-ms": "90000" }, 1.5],
  ["the moment of a plan", { "anthropic-ratelimit-unified-reset": inSeconds(90) }, 90],
  ["the moment of a gateway", { "x-ratelimit-reset": String(NOW + 90 * MINUTE) }, 90],
])("reads when a limit is reset from the headers: %s", (_, headers, minutes) => {
  expect(resetOf("429 Too many requests", headers)).toBeCloseTo(minutes, 5);
});

it("goes by what is said of this limit before headers", () => {
  expect(resetOf('429: {"resets_in_seconds":5400}', { "retry-after": "60" })).toBeCloseTo(90, 5);
});

it("makes up no time, and takes no other error for a limit", () => {
  expect(resetOf("429 Too many requests")).toBeUndefined();
  expect(resetOf("429 Too many requests", { "retry-after": "soon" })).toBeUndefined();
  expect(resetOf("429 Too many requests", { "x-ratelimit-reset": inSeconds(-90) })).toBeUndefined();
  expect(resetOf(`429: {"resets_at":99999999999999999}`)).toBeUndefined();
  expect(resetOf("Overloaded", { "retry-after": "60" }, 529)).toBeUndefined();
  // No time gives an account credit.
  expect(resetOf('429: {"code":"insufficient_quota"}', { "retry-after": "60" })).toBeUndefined();
  expect(limitOf("Connection error. try again in 60s", undefined)).toBeUndefined();
});

it.each([
  ["a limit", 429, "", true],
  ["a key that is refused", 401, "", true],
  ["trouble of its own", 529, "", true],
  ["no way there", undefined, "Connection error.", true],
  ["an answer that breaks off", 200, '{"type":"overloaded_error"}', true],
  ["an account with nothing left", 400, "You're out of extra usage.", true],
  ["a wrong request", 400, "prompt is too long", false],
  ["a model that is not there", 404, "", false],
])("tells what a provider cannot now from what it was asked wrongly: %s", (_, status, error, expected) => {
  expect(failureOf(error, status === undefined ? undefined : { status, headers: {}, at: NOW }).isUnable === true).toBe(
    expected,
  );
});

it("keeps a requested wait without inventing a rate limit on an overloaded service", () => {
  expect(failureOf("busy", { status: 529, headers: { "retry-after": "3" }, at: NOW })).toEqual({
    isUnable: true,
    failureKind: "overloaded",
    retryAfter: 3000,
  });
});
