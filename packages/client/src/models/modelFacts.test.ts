import { ModelId, NOTHING_KNOWN } from "@loft/domain/Model";
import { EngineId } from "@loft/domain/Engine";
import type { ModelFacts } from "@loft/domain/Model";
import { expect, it } from "vite-plus/test";

import { factsOf } from "#/models/modelFacts.ts";

const told = (facts: Partial<ModelFacts>) =>
  factsOf({
    id: ModelId.make("cloud/big"),
    engine: EngineId.make("pi"),
    name: "Big",
    vendor: "v",
    provider: "cloud",
    efforts: [],
    defaultEffort: "off",
    superseded: false,
    facts: { ...NOTHING_KNOWN, ...facts },
  }).map(({ label, value }) => `${label}: ${value}`);

const rates = { cacheRead: 0, cacheWrite: 0 };

it("tells what helps to choose a model: window, longest answer, price and where it is offered", () => {
  const price = {
    input: 2.5,
    output: 15,
    ...rates,
    tiers: [{ above: 272_000, input: 5, output: 22.5, ...rates }],
  };
  expect(told({ window: 1_000_000, longestAnswer: 128_000, takes: ["text", "image"], price })).toEqual([
    "Context: 1M tokens",
    "Longest answer: 128K tokens",
    "Per 1M tokens: $2.50 in, $15 out",
    "Above 272K: $5 in, $22.50 out",
    "From: cloud",
  ]);
});

it("never makes up what nobody knows, nor takes an unknown price for none", () => {
  expect(told({})).toEqual(["Per 1M tokens: Price unknown", "From: cloud"]);
});

it("says that a model sees no images", () => {
  expect(told({ takes: ["text"] })).toEqual(["Images: Not supported", "Per 1M tokens: Price unknown", "From: cloud"]);
});
