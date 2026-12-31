import { NOTHING_SPENT } from "./Usage.ts";
import { describe, expect, it } from "vite-plus/test";

import { contextNotice, costOf, dollars, shortSpent, spentLabel, rateOf } from "./usageWords.ts";

it("shows small costs as far as something is to be seen", () => {
  expect([12.345, 0.21, 0.0421, 0.0004, 0.00001].map(dollars)).toEqual([
    "$12.35",
    "$0.21",
    "$0.042",
    "$0.0004",
    "<$0.0001",
  ]);
});

it("never says that something was free when nobody knows its price", () => {
  expect(costOf({ cost: null, unpriced: 10 })).toBe("price unknown");
  expect(costOf({ cost: 1.5, unpriced: 10 })).toBe("at least $1.50");
  expect(costOf({ cost: 1.5, unpriced: 0 })).toBe("$1.50");
  // What a person said costs nothing.
  expect(costOf({ cost: 0, unpriced: 0 })).toBe("$0");
  expect(spentLabel({ ...NOTHING_SPENT, input: 12_000, output: 400, cost: 0.21 })).toBe("12.4K tokens · $0.21");
  // At a glance there is no room to say that it is not known.
  expect(shortSpent({ ...NOTHING_SPENT, input: 30_000, cost: 0.17 })).toBe("$0.17 · 30K tokens");
  expect(shortSpent({ ...NOTHING_SPENT, input: 30_000, unpriced: 30_000 })).toBe("30K tokens");
});

describe("what is told of a context while nobody looks at it", () => {
  const usual = { context: 50_000, window: 200_000, compactsAt: 160_000, dearerAbove: null };

  it("is nothing while there is room, or while nobody knows how full it is", () => {
    expect(contextNotice(usual)).toBeUndefined();
    expect(contextNotice({ ...usual, context: null })).toBeUndefined();
    expect(contextNotice({ ...usual, window: null, compactsAt: null })).toBeUndefined();
  });

  it("is that it is near to where it is summed up", () => {
    expect(contextNotice({ ...usual, context: 155_000 })).toBe("Will be compacted soon: 155K of 160K tokens");
  });

  it("is that tokens cost more, only once it is above that", () => {
    expect(contextNotice({ ...usual, dearerAbove: 100_000 })).toBeUndefined();
    expect(contextNotice({ ...usual, context: 100_000, dearerAbove: 100_000 })).toBeUndefined();
    expect(contextNotice({ ...usual, context: 100_001, dearerAbove: 100_000 })).toBe(
      "Above 100K tokens, where every token costs more",
    );
  });
});

it("says what a million tokens cost, with cents where there are some", () => {
  expect([4, 2.5, 0.075, 0.3, 22.5].map(rateOf)).toEqual(["$4", "$2.50", "$0.075", "$0.30", "$22.50"]);
});
