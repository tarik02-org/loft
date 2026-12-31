import { expect, it } from "vite-plus/test";

import { limitsIn } from "./headerLimits.ts";

const HOUR = 3_600_000;
const RESETS = 1_800_000_000;
const model = (id: string) => ({ id, name: id });
const MODELS = ["claude-opus-5-6", "claude-sonnet-5-6", "gpt-6-sol", "gpt-6-spark"].map(model);
const said = (headers: Readonly<Record<string, string>>, of = "gpt-6-sol") =>
  limitsIn(headers, of, MODELS).map(({ account: _account, ...limit }) => limit);

it("reads the windows of a Claude plan, and those that only some of its models have", () => {
  const unified = (claim: string, utilization: string, status = "allowed") => ({
    [`anthropic-ratelimit-unified-${claim}-utilization`]: utilization,
    [`anthropic-ratelimit-unified-${claim}-reset`]: String(RESETS),
    [`anthropic-ratelimit-unified-${claim}-status`]: status,
  });
  const limits = said(
    {
      ...unified("5h", "0.07"),
      ...unified("7d", "1.02", "rejected"),
      ...unified("7d_opus", "0.5"),
      // Money, what nobody can name, and what is of the request as a whole.
      ...unified("overage", "0.99"),
      ...unified("7d_oi", "0.4"),
      "anthropic-ratelimit-unified-status": "rejected",
      "anthropic-ratelimit-unified-representative-claim": "seven_day",
      "anthropic-ratelimit-requests-remaining": "49",
    },
    "claude-opus-5-6",
  );
  const until = RESETS * 1000;
  expect(limits).toEqual([
    { pool: null, models: null, window: 5 * HOUR, used: 0.07, until, isReached: false },
    { pool: null, models: null, window: 168 * HOUR, used: 1.02, until, isReached: true },
    { pool: "Opus", models: ["claude-opus-5-6"], window: 168 * HOUR, used: 0.5, until, isReached: false },
  ]);
});

/** Of one family, by the length of the window in minutes. */
const codex = (family: string, which: "primary" | "secondary", used: number, minutes: number) => ({
  [`x-${family}-${which}-used-percent`]: String(used),
  [`x-${family}-${which}-window-minutes`]: String(minutes),
  [`x-${family}-${which}-reset-at`]: String(RESETS),
});

it("tells the windows of a ChatGPT plan by their length, and leaves out one without any", () => {
  // The week may be the first of the two.
  const limits = said({
    ...codex("codex", "primary", 42, 10_080),
    ...codex("codex", "secondary", 0, 0),
    "x-codex-active-limit": "premium",
    "x-codex-plan-type": "pro",
  });
  expect(limits).toEqual([
    { pool: null, models: null, window: 168 * HOUR, used: 0.42, until: RESETS * 1000, isReached: false },
  ]);
  expect(said({ ...codex("codex", "primary", 100, 300) })).toMatchObject([
    { pool: null, window: 5 * HOUR, used: 1, isReached: true },
  ]);
});

it("leaves out a length and an end that cannot be, as nobody could keep them", () => {
  expect(said(codex("codex", "primary", 42, 1e300))).toEqual([]);
  expect(said({ "anthropic-ratelimit-unified-99999999999999999h-utilization": "0.5" })).toEqual([]);
  expect(said({ ...codex("codex", "primary", 42, 1.234567), "x-codex-primary-reset-at": "1e300" })).toMatchObject([
    { window: 74_074, until: null },
  ]);
});

it("does not take the limit of one model for that of the plan", () => {
  const spark = {
    ...codex("codex", "primary", 90, 300),
    ...codex("codex-reef", "primary", 90, 300),
    "x-codex-reef-limit-name": "GPT-6-Spark",
    "x-codex-active-limit": "codex_reef",
  };
  const own = { pool: "GPT-6-Spark", models: ["gpt-6-spark"], window: 5 * HOUR, used: 0.9 };
  expect(said(spark, "gpt-6-spark")).toMatchObject([own]);
  // It stands in the plain headers alone.
  expect(
    said({ ...codex("codex", "primary", 90, 300), "x-codex-active-limit": "codex_reef" }, "gpt-6-spark"),
  ).toMatchObject([{ ...own, pool: "gpt-6-spark" }]);
  // Another request has it beside the plan.
  expect(said({ ...spark, ...codex("codex", "primary", 10, 300), "x-codex-active-limit": "premium" })).toMatchObject([
    { pool: null, used: 0.1 },
    own,
  ]);
});

it("knows nothing of an answer that says nothing of a plan", () => {
  expect(said({})).toEqual([]);
  expect(said({ "content-type": "text/event-stream", "x-ratelimit-remaining-requests": "4999" })).toEqual([]);
  expect(said({ "x-codex-primary-used-percent": "much" })).toEqual([]);
});
