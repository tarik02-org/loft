import { ModelId } from "@loft/domain/Model";
import { expect, it } from "vite-plus/test";

import type { HeardLimit, ProviderLimits } from "../LimitRpcs.ts";
import { usedOf } from "../whatIsUsed.ts";
import { apart, quotaRing, limitOfModel, nameOf, resetTime } from "./limitWords.ts";

const [NOW, HOUR] = [1_800_000_000_000, 3_600_000];
const limit = (more: Partial<HeardLimit> = {}): HeardLimit => ({
  pool: null,
  models: null,
  window: 5 * HOUR,
  used: 0.5,
  until: NOW + HOUR,
  isReached: false,
  heardAt: NOW,
  ...more,
});
const heard = (...accounts: ProviderLimits["accounts"]): ReadonlyArray<ProviderLimits> => [
  { provider: "boat", accounts },
];
const alone = (...limits: ReadonlyArray<HeardLimit>) => heard({ account: null, limits, problems: [] });
const account = (key: string) => ({ key, masked: `${key}••••` });
const usedFor = (all: ReadonlyArray<ProviderLimits>, model = "boat/opus") =>
  limitOfModel(all, ModelId.make(model), NOW)?.used;

it("names a window by its length, and the models that it is for", () => {
  const names = [5 * HOUR, 24 * HOUR, 7 * 24 * HOUR, 30 * 24 * HOUR, null].map((window) =>
    nameOf({ window, pool: null }),
  );
  expect(names).toEqual(["5 hours", "1 day", "Week", "30 days", "Limit"]);
  expect(nameOf({ window: 7 * 24 * HOUR, pool: "Opus" })).toBe("Week, Opus");
});

it("never takes what nobody knows for nothing", () => {
  expect(usedOf(limit({ used: null }), NOW)).toBeNull();
  // It has begun anew since it was heard.
  expect(usedOf(limit({ until: NOW - 1 }), NOW)).toBeNull();
  expect(resetTime(limit({ until: NOW - 1 }), NOW)).toBeUndefined();
  // One that refuses is full, whatever it says beside that.
  expect(usedOf(limit({ used: 0.99, isReached: true }), NOW)).toBe(1);
  expect(usedOf(limit({ used: 0 }), NOW)).toBe(0);
});

it("goes for a model by the fullest of its limits", () => {
  const all = alone(limit({ used: 0.2 }), limit({ used: 0.9, pool: "Opus", models: ["opus"] }));
  expect([usedFor(all), usedFor(all, "boat/sonnet"), usedFor(all, "pier/opus")]).toEqual([0.9, 0.2, undefined]);
  // Nobody can say which models a pool is for: so it is said of none.
  expect(usedFor(alone(limit({ used: 0.9, pool: "Fable" })))).toBeUndefined();
  expect(limitOfModel(all, ModelId.make("boat/opus"), NOW)?.lines).toEqual([
    { label: "5 hours", value: expect.stringMatching(/^20% used, resets /) },
    { label: "5 hours, Opus", value: expect.stringMatching(/^90% used, resets /) },
  ]);
});

it("goes by the account with the most left where there are several, with their names hidden", () => {
  const [full, half] = [
    { account: account("ta"), limits: [limit({ used: 1 })], problems: [] },
    { account: account("jo"), limits: [limit({ used: 0.5 })], problems: [] },
  ];
  expect(usedFor(heard(full, half))).toBe(0.5);
  // One of them may have all of it left.
  expect(usedFor(heard(full, { account: account("jo"), limits: [limit({ used: null })], problems: [] }))).toBeNull();
  expect(limitOfModel(heard(full, half), ModelId.make("boat/opus"), NOW)?.lines.map(({ label }) => label)).toEqual([
    "ta••••, 5 hours",
    "jo••••, 5 hours",
  ]);
});

const plan = (pool: string, models: ReadonlyArray<string>, used: number | null) => limit({ pool, models, used });
it("leaves out an account whose plan is for other models", () => {
  const all = heard(
    { account: account("ta"), limits: [plan("Claude", ["opus"], 0.9)], problems: [] },
    { account: account("jo"), limits: [plan("ChatGPT", ["sol"], null)], problems: [] },
  );
  expect(usedFor(all)).toBe(0.9);
  expect(usedFor(all, "boat/sol")).toBeUndefined();
});

it("tells what nobody knows from the rest: a limit, an account and a provider", () => {
  const [week, over] = [limit({ window: 168 * HOUR, used: null }), limit({ until: NOW - 1 })];
  const [ta, jo] = [account("ta"), account("jo")];
  const { known, unknown } = apart(
    [
      { provider: "boat", accounts: [{ account: null, limits: [limit(), week], problems: [] }] },
      {
        provider: "pier",
        accounts: [
          { account: ta, limits: [limit({ used: 0 })], problems: [] },
          { account: jo, limits: [week, over], problems: [] },
        ],
      },
      { provider: "raft", accounts: [] },
      { provider: "buoy", accounts: [{ account: null, limits: [over], problems: [] }] },
      { provider: "quay", accounts: [{ account: ta, limits: [week], problems: [] }] },
    ],
    NOW,
  );
  expect(known).toEqual([
    { provider: "boat", accounts: [{ account: null, limits: [limit()], problems: [] }] },
    // Nothing used is known too.
    { provider: "pier", accounts: [{ account: ta, limits: [limit({ used: 0 })], problems: [] }] },
  ]);
  expect(unknown).toEqual([
    { provider: "boat", account: null, limit: week, problems: [] },
    { provider: "pier", account: jo, limit: null, problems: [] },
    { provider: "raft", account: null, limit: null, problems: [] },
    { provider: "buoy", account: null, limit: null, problems: [] },
    { provider: "quay", account: ta, limit: null, problems: [] },
  ]);
});

it("weights each provider once and warns for the fullest limit, not the average", () => {
  const other = { provider: "pier", accounts: [{ account: null, limits: [limit({ used: 0.2 })], problems: [] }] };
  const ring = (one: HeardLimit) => quotaRing([...alone(limit({ used: 0 }), one), other], NOW);
  expect(ring(limit({ used: 0.6 }))).toEqual({ used: 0.4, tone: "normal", label: "boat: 60% used, pier: 20% used" });
  expect(ring(limit({ used: 0.8 }))?.tone).toBe("warning");
  expect(ring(limit({ isReached: true }))).toMatchObject({ tone: "error", used: 0.6 });
  expect(quotaRing(alone(limit({ until: NOW }), limit({ used: null })), NOW)).toBeUndefined();
  expect(quotaRing(alone(limit({ used: 0 })), NOW)?.used).toBe(0);
});
