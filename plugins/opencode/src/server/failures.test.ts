import { expect, it } from "vite-plus/test";

import type { Trouble } from "./api.ts";
import { failureOf } from "./failures.ts";

const NOW = 1_000_000;
const failed = (type: string, more: Partial<Trouble> = {}) =>
  failureOf({ type, message: "Enough for now", ...more }, "boat", NOW);

it("says how to sign in where the sign-in counts no more", () => {
  expect(failed("provider.auth", { status: 401 })).toEqual({
    reason:
      "The service does not accept the sign-in of OpenCode on boat. How to sign in is in Settings, under Providers.",
    isUnable: true,
    failureKind: "auth",
  });
});

it("says until when a limit lasts, if the service does", () => {
  const reason = "The limit of the account is reached: Enough for now";
  expect(failed("provider.rate-limit", { status: 429, retryAfterMs: 5000 })).toEqual({
    reason,
    isUnable: true,
    failureKind: "rate_limit",
    retryAfter: 5000,
    limit: { resetsAt: NOW + 5000 },
  });
  expect(failed("provider.rate-limit")).toEqual({ reason, isUnable: true, failureKind: "rate_limit" });
});

it.each<readonly [string, string, Partial<Trouble>, string, string | undefined]>([
  ["no way there", "provider.transport", {}, "The service can't be reached: Enough for now", "transient"],
  ["trouble of its own", "provider.error", { status: 503 }, "The service refused: Enough for now", "transient"],
  ["no money left", "provider.error", { status: 402 }, "The service refused: Enough for now", "quota"],
  ["a wrong request", "provider.error", { status: 400 }, "The service refused: Enough for now", "prompt"],
  ["something else", "unknown", {}, "The service refused: Enough for now", undefined],
])("tells what the service cannot now from what it was asked wrongly: %s", (_, type, more, reason, failureKind) => {
  expect(failed(type, more)).toEqual({
    reason,
    failureKind,
    ...(failureKind && failureKind !== "prompt" ? { isUnable: true } : {}),
  });
});

it("knows an account with nothing left, whatever the status", () => {
  expect(failed("provider.error", { status: 400, message: "You're out of extra usage." })).toEqual({
    reason: expect.stringMatching(/has no usage left.*: You're out of extra usage\.$/),
    isUnable: true,
    failureKind: "quota",
  });
});

it("says that the agent broke where nobody says why", () => {
  expect(failureOf(undefined, "boat", NOW)).toEqual({ reason: "The agent broke." });
});

it("does not take a tool's status for that of the service", () => {
  expect(failed("tool", { status: 503 })).toEqual({
    reason: "The service refused: Enough for now",
    failureKind: "tool",
  });
});

it("uses the free tier's retry delay for cooldown, not as a promised account reset", () => {
  const message =
    "Free usage limit reached. Connect a provider or subscribe to OpenCode Go to keep going, or switch models.";
  expect(failed("provider.free-limit", { message, status: 429, retryAfterMs: 3_900_000 })).toEqual({
    reason: message,
    failureKind: "rate_limit",
    retryAfter: 3_900_000,
    isUnable: true,
  });
});
