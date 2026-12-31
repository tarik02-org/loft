import { describe, expect, it } from "@effect/vitest";

import { pays, paysLate } from "./pays.ts";

// In dollars for a million tokens, as their makers have them in December 2026.
const OPUS = { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5, tiers: [] };
const SOL = { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5, tiers: [] };

describe("whether a summary in time pays", () => {
  it.each([
    ["Claude Opus 5.6", OPUS],
    ["GPT-6.2 Sol", SOL],
  ])("is so from about 110,000 tokens on with %s", (_name, price) => {
    expect([50_000, 100_000, 120_000, 500_000].map((size) => pays(size, price))).toEqual([false, false, true, true]);
  });
  it("is not so where what is kept costs as much as anything else", () => {
    expect(pays(500_000, { ...OPUS, cacheRead: 4, cacheWrite: 0 })).toBe(false);
  });
  it("is not so where nothing costs anything", () => {
    expect(pays(500_000, { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, tiers: [] })).toBe(false);
  });
});

describe("whether a summary pays once all has to be read anew", () => {
  it.each([
    ["Claude Opus 5.6", OPUS],
    ["GPT-6.2 Sol", SOL],
  ])("is so from about 125,000 tokens on with %s", (_name, price) => {
    expect([20_000, 110_000, 140_000, 500_000].map((size) => paysLate(size, price))).toEqual([
      false,
      false,
      true,
      true,
    ]);
  });
  it("is not so where nothing costs anything", () => {
    expect(paysLate(500_000, { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, tiers: [] })).toBe(false);
  });
});
