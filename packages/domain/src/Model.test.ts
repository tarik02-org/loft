import { expect, it } from "vite-plus/test";

import { callCost, dearerAbove, ModelId, roomOf, vendorOf } from "./Model.ts";
import type { Price } from "./Model.ts";
import { compactsAt } from "./Profile.ts";
import { contextFor } from "./howModelsWork.ts";

/** https://developers.openai.com/api/docs/models/gpt-6.2-sol: from 272K on for the full request. */
const SOL: Price = {
  input: 2,
  output: 10,
  cacheRead: 0.1,
  cacheWrite: 2.5,
  tiers: [{ above: 272_000, input: 4, output: 15, cacheRead: 0.2, cacheWrite: 5 }],
};
const GPT = { window: 1_050_000, longestInput: 922_000, price: SOL };
const priced = (...sizes: ReadonlyArray<number>): Price => ({
  ...SOL,
  tiers: sizes.map((above, index) => ({ above, input: 4 + index, output: 15, cacheRead: 0.2, cacheWrite: 5 })),
});

it("counts a whole call at the price of its size, with what came from the cache", () => {
  const tokens = { input: 72_000, output: 1000, cacheRead: 200_000, cacheWrite: 0 };
  expect(callCost(tokens, SOL)).toBeCloseTo(0.144 + 0.01 + 0.02, 10);
  expect(callCost({ ...tokens, input: 72_001 }, SOL)).toBeCloseTo(0.288004 + 0.015 + 0.04, 10);
  // What is written does not make it larger.
  expect(callCost({ ...tokens, output: 100_000 }, SOL)).toBeCloseTo(0.144 + 1 + 0.02, 10);
});

it("takes the last size that a call is over", () => {
  const costs = [1000, 2000, 3000].map((input) =>
    callCost({ input, output: 0, cacheRead: 0, cacheWrite: 0 }, priced(1000, 2000)),
  );
  expect(costs).toEqual([0.002, 0.008, 0.015]);
});

it("has as much room as the model takes in, where that is less than its window", () => {
  expect(roomOf(GPT)).toBe(922_000);
  expect(roomOf({ window: 200_000, longestInput: 922_000 })).toBe(200_000);
  expect(roomOf({ window: 200_000, longestInput: null })).toBe(200_000);
  expect(roomOf({ window: null, longestInput: null })).toBeNull();
});

const NO_WORD = { context: null, limit: undefined };
type Facts = Parameters<typeof contextFor>[0];
/** Where nobody says anything. */
const summedUp = (facts: Facts) =>
  compactsAt(null, facts, { context: contextFor(facts, null, null, undefined), limit: undefined });

it("sums up before tokens cost more, unless a person says when", () => {
  expect(summedUp(GPT)).toBe(217_600);
  expect(compactsAt({ _tag: "Percent", percent: 80 }, GPT, NO_WORD)).toBe(737_600);
  expect(compactsAt({ _tag: "Tokens", tokens: 500_000 }, GPT, NO_WORD)).toBe(500_000);
  // 95 % of what it takes in, and not of the window.
  expect(compactsAt({ _tag: "Tokens", tokens: 1_000_000 }, GPT, NO_WORD)).toBe(875_900);
  expect(summedUp({ window: 200_000, longestInput: null, price: SOL })).toBe(160_000);
  expect(summedUp({ window: null, longestInput: null, price: null })).toBeNull();
});

it("does not sum up all the time for a price that rises early", () => {
  const facts = { window: 256_000, longestInput: null };
  expect(summedUp({ ...facts, price: priced(32_000) })).toBe(204_800);
  expect(summedUp({ ...facts, price: priced(32_000, 128_000) })).toBe(102_400);
  expect(dearerAbove(priced(32_000, 128_000))).toBe(32_000);
});

const vendor = (id: string, made?: string) =>
  vendorOf({ id: ModelId.make(id), ...(made === undefined ? {} : { made }) });
it("says who made a model: its family, or its maker by the catalogs or its name, or else who provides it", () => {
  expect(
    [
      "cpa/claude-opus-5-6",
      "router/qwen/qwen3.8-max",
      "cpa/kimi-k3.1-pro",
      "cpa/glm-5.4",
      "cpa/minimax-m4",
      "cpa/grok-4.7",
      "cpa/devstral-2512",
      "cpa/llama-4-maverick",
    ].map((id) => vendor(id)),
  ).toEqual(["Claude", "Qwen", "Kimi", "GLM", "MiniMax", "Grok", "Mistral", "Meta"]);
  expect(vendor("cpa/trinity-large", "arcee-ai/trinity-large")).toBe("Arcee AI");
  expect(vendor("router/upstage/solar-pro")).toBe("Upstage");
  // A path at the provider is nobody's name.
  expect(vendor("fire/accounts/fire/models/solar-pro")).toBe("fire");
  expect(vendor("cpa/big-pickle")).toBe("cpa");
});
