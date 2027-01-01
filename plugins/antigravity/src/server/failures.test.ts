import { expect, it } from "vite-plus/test";

import { failureOf, troubleIn } from "./failures.ts";

const NOW = 1_000_000;
const said = (status: number, message = "Enough for now", more = "") =>
  `the model failed: Error ${status}, Message: ${message}, Status: SOME_WORD${more}`;

it("knows what went wrong from a word of the agent", () => {
  expect(troubleIn("\n⚠ It broke.\nBadly. ")).toBe("It broke.\nBadly.");
  expect(troubleIn("⚠ Mind the crane")).toBeUndefined();
  expect(troubleIn("Beware:\n⚠ Mind the crane")).toBeUndefined();
});

it("says until when a limit lasts, if the service does", () => {
  const reason = "The limit of the account is reached: Enough for now";
  expect(failureOf(said(429, undefined, ", Details: [map[retryDelay:7200.5s]]"), "boat", NOW)).toEqual({
    reason,
    isUnable: true,
    failureKind: "rate_limit",
    retryAfter: 7_200_500,
    limit: { resetsAt: NOW + 7_200_500 },
  });
  expect(failureOf(said(429), "boat", NOW)).toEqual({ reason, isUnable: true, failureKind: "rate_limit" });
});

it.each([401, 403])("says how to sign in where the sign-in counts no more: %i", (status) => {
  expect(failureOf(said(status), "boat", NOW)).toEqual({
    reason:
      "Google does not accept the sign-in of Antigravity on boat. How to sign in is in Settings, under Providers.",
    isUnable: true,
    failureKind: "auth",
  });
});

it("tells what the service cannot now from what it was asked wrongly, and has the rest as it was said", () => {
  expect(failureOf(said(503), "boat", NOW)).toEqual({
    reason: "Antigravity did not answer: Enough for now",
    isUnable: true,
    failureKind: "transient",
  });
  expect(failureOf(said(400), "boat", NOW)).toEqual({
    failureKind: "prompt",
    reason: "Antigravity did not answer: Enough for now",
  });
  expect(failureOf("something broke", "boat", NOW)).toEqual({ reason: "Antigravity did not answer: something broke" });
  expect(failureOf(said(400, "insufficient_quota"), "boat", NOW)).toEqual({
    reason: expect.stringContaining("has no usage left"),
    isUnable: true,
    failureKind: "quota",
  });
});
