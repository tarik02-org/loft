import type { HarnessModel } from "@loft/domain/Harness";
import * as DateTime from "effect/DateTime";
import { expect, it } from "vite-plus/test";

import { limitsAsked, limitsTold, whyNoLimits } from "./limitsSaid.ts";

const HOUR = 3_600_000;
const RESETS = 1_800_000_000;
const model = (id: string, made: string): HarnessModel => ({ id, name: id, made, efforts: null });
const MODELS = [model("opus", "anthropic/claude-opus-5-6"), model("sonnet[1m]", "anthropic/claude-sonnet-5-6")];

it("reads all windows that come with an answer, as parts of one and with their ends", () => {
  const told = limitsTold(
    {
      status: "allowed_warning",
      resetsAt: RESETS + 1,
      rateLimitType: "seven_day",
      utilization: 0.8,
      unifiedWindows: {
        five_hour: { utilization: 0.17, resetsAt: RESETS },
        seven_day: { utilization: 0.8, resetsAt: RESETS + 1, status: "allowed_warning" },
        something_new: { utilization: 1 },
      },
    },
    MODELS,
  );
  const all = { account: null, pool: null, models: null, isReached: false };
  expect(told).toHaveLength(2);
  expect(told).toContainEqual({ ...all, window: 5 * HOUR, used: 0.17, until: RESETS * 1000 });
  expect(told).toContainEqual({ ...all, window: 168 * HOUR, used: 0.8, until: (RESETS + 1) * 1000 });
});

it("reads the one window that an older program tells of, and which one refuses", () => {
  const refused = { status: "rejected", resetsAt: RESETS, rateLimitType: "seven_day_opus" };
  expect(limitsTold(refused, MODELS)).toEqual([
    {
      account: null,
      pool: "Opus",
      models: ["opus"],
      window: 168 * HOUR,
      used: null,
      until: RESETS * 1000,
      isReached: true,
    },
  ]);
  // Money, and what is in a form that nobody knows.
  expect(limitsTold({ status: "allowed", rateLimitType: "overage", utilization: 0.99 }, MODELS)).toEqual([]);
  expect(limitsTold({ status: "allowed", rateLimitType: "five_hour", utilization: "much" }, MODELS)).toEqual([]);
  expect(limitsTold({ status: "allowed", unifiedWindows: "none" }, MODELS)).toEqual([]);
});

it("reads what the program answers, as parts of a hundred and with dates", () => {
  const until = "2027-01-15T08:00:00.123456+00:00";
  const at = DateTime.toEpochMillis(DateTime.makeUnsafe(until));
  const asked = limitsAsked(
    {
      subscription_type: "max",
      rate_limits_available: true,
      rate_limits: {
        five_hour: { utilization: 37, utilization_precise: 37.4, resets_at: until },
        seven_day: { utilization: 100, utilization_precise: 99.6, resets_at: until },
        seven_day_opus: null,
        seven_day_sonnet: { utilization: null, resets_at: null },
        model_scoped: [
          { display_name: "Fable", utilization: 12, resets_at: null },
          { display_name: "Sonnet", utilization: 5, resets_at: null },
        ],
        extra_usage: { is_enabled: true, monthly_limit: 100, used_credits: 3, utilization: 3 },
      },
    },
    MODELS,
  );
  expect(asked?.map(({ pool, window, used, until: end, isReached }) => [pool, window, used, end, isReached])).toEqual([
    [null, 5 * HOUR, 0.374, at, false],
    [null, 168 * HOUR, 0.996, at, true],
    ["Sonnet", 168 * HOUR, null, null, false],
    ["Fable", 168 * HOUR, 0.12, null, false],
  ]);
  expect(asked?.map(({ models }) => models)).toEqual([null, null, ["sonnet[1m]"], null]);
});

it("keeps an expired epoch reset timestamp instead of treating it as unknown", () => {
  const asked = limitsAsked(
    { rate_limits: { five_hour: { utilization: 80, resets_at: "1970-01-01T00:00:00Z" } } },
    MODELS,
  );
  expect(asked).toMatchObject([{ window: 5 * HOUR, used: 0.8, until: 0 }]);
});

it("knows nothing of a sign-in without a plan, or of an answer in another form", () => {
  expect(limitsAsked({ rate_limits_available: false, rate_limits: null }, MODELS)).toBeUndefined();
  expect(limitsAsked(undefined, MODELS)).toBeUndefined();
  expect(limitsAsked({ rate_limits: { five_hour: "full" } }, MODELS)).toEqual([]);
});

const why = (more: object) => whyNoLimits({ subscription_type: "team", rate_limits_available: true, ...more });
it("tells apart for the log why there is no limit", () => {
  expect(why({ rate_limits_available: false, rate_limits: null })).toContain("plan: team");
  expect(why({ rate_limits: null })).toBe("Its maker did not tell it");
  expect(why({ rate_limits: { seven_day_cowork: null } })).toContain("seven_day_cowork");
  expect(whyNoLimits("full")).toContain("a form that is not known");
});
