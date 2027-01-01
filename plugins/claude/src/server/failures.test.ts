import { expect, it } from "vite-plus/test";

import { failureOf, reasonOf } from "./failures.ts";
import type { Trouble } from "./failures.ts";

const BROKE = { subtype: "error_during_execution" };
const trouble = (kind: string, detail = "", status: number | null = null): Trouble => ({ kind, status, detail });
const ACCOUNT = { harness: "boat", host: "pier" };

it("says what the provider said, without the words of the program around it", () => {
  const said = (detail: string) => reasonOf(BROKE, trouble("invalid_request", detail));
  const reason = "The provider refused the request: No such thing";
  expect(said("API Error: 400 No such thing")).toBe(reason);
  expect(said("API Error: Request rejected (400) · No such thing")).toBe(reason);
  expect(said("No such thing")).toBe(reason);
  // Of a program that is newer.
  expect(reasonOf(BROKE, trouble("something_new", "API Error: 400 No such thing"))).toBe(reason);
});

it("tells a key that is wrong from one that may not do that, also where only the end of the run says which", () => {
  const wrong = "The provider does not accept the API key. Enter another one in Settings, under Providers.";
  const failed = trouble("authentication_failed", "API Error: 403 Not for you");
  expect(reasonOf(BROKE, trouble("authentication_failed", "", 401))).toBe(wrong);
  expect(reasonOf({ ...BROKE, api_error_status: 403 }, failed)).toBe(
    "The provider does not let this API key do that: Not for you",
  );
  expect(reasonOf({ ...BROKE, api_error_status: 403 }, { ...failed, status: 401 })).toBe(wrong);
});

it("speaks of the account and not of a key where somebody has signed in", () => {
  expect(reasonOf(BROKE, trouble("authentication_failed"), ACCOUNT)).toBe(
    "Claude Code is not signed in on pier. How to sign in is in Settings, under Providers.",
  );
  expect(reasonOf(BROKE, trouble("rate_limit", "API Error: 429 Back at noon"), ACCOUNT)).toBe(
    "The limit of the plan is reached: Back at noon",
  );
  expect(reasonOf(BROKE, trouble("rate_limit"), ACCOUNT)).toBe("The limit of the plan is reached.");
  // What is the same for both.
  expect(reasonOf(BROKE, trouble("overloaded"), ACCOUNT)).toBe(reasonOf(BROKE, trouble("overloaded")));
});

it("tells a provider that has trouble from one that is not there", () => {
  expect(reasonOf(BROKE, trouble("server_error", "Connection error."))).toBe(
    "The provider can't be reached: Connection error.",
  );
  expect(reasonOf(BROKE, trouble("server_error", "", 503))).toBe(
    "The provider has trouble (503). Try again in a while.",
  );
});

it("says why a run ended that no provider has ended", () => {
  expect(reasonOf({ subtype: "error_max_turns" }, undefined)).toBe("The agent took too many steps.");
  expect(reasonOf({ subtype: "error_max_budget_usd" }, undefined)).toBe("The run cost more than it may.");
  expect(reasonOf(BROKE, undefined)).toBe("The agent broke.");
  expect(reasonOf({ ...BROKE, terminal_reason: "prompt_too_long" }, trouble("invalid_request", "too long"))).toMatch(
    /^This thread is longer than the model can handle/,
  );
});

it("knows when another provider may well answer, and when none would", () => {
  const isUnable = (problem: Trouble | undefined) => failureOf(BROKE, problem).isUnable === true;
  const kinds = ["rate_limit", "authentication_failed", "overloaded", "server_error", "billing_error"];
  expect(kinds.map((kind) => isUnable(trouble(kind)))).toEqual(kinds.map(() => true));
  const asked = ["invalid_request", "max_output_tokens", "model_not_found", "something_new"];
  expect(asked.map((kind) => isUnable(trouble(kind)))).toEqual(asked.map(() => false));
  expect(isUnable(undefined)).toBe(false);
  const empty = trouble("invalid_request", "API Error: 400 You're out of extra usage.");
  expect(isUnable(empty)).toBe(true);
  expect(reasonOf(BROKE, empty)).toMatch(/has no usage left.*: You're out of extra usage\.$/);
});

it("uses the final status, except where the request or the stop ended this turn", () => {
  const result = { ...BROKE, api_error_status: 503 };
  expect(failureOf(result, undefined)).toEqual({ failureKind: "transient", isUnable: true });
  expect(failureOf(result, trouble("unknown", "auth_unavailable"))).toEqual({ failureKind: "auth", isUnable: true });
  expect(failureOf({ ...result, terminal_reason: "prompt_too_long" }, undefined)).toEqual({
    failureKind: "context_length",
  });
  expect(failureOf({ ...result, terminal_reason: "aborted_tools" }, undefined)).toEqual({ failureKind: "cancelled" });
});
