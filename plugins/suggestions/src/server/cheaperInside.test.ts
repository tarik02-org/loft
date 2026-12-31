import type { Price } from "@loft/domain/Model";
import * as Effect from "effect/Effect";
import { expect, it } from "vite-plus/test";

import { isCheaperInside } from "./cheaperInside.ts";

/** What a million tokens cost, with a tenth for what the provider keeps. */
const priced = (input: number): Price => ({
  input,
  output: 5 * input,
  cacheRead: input / 10,
  cacheWrite: 1.25 * input,
  tiers: [],
});
const [DEAR, CHEAP] = [priced(4), priced(1)];
const after = (size: number | null, price: Price | null, answered = "word ".repeat(600)) => ({
  asked: "make the parser read dates",
  answered,
  aside: { ask: () => Effect.succeed(""), size, price },
});

it("goes by what either costs: a short thread of a cheap model is asked itself, and a long one is not", () => {
  expect(isCheaperInside(after(3000, CHEAP), CHEAP)).toBe(true);
  expect(isCheaperInside(after(169_000, CHEAP), CHEAP)).toBe(false);
  // As it was found: many times as dear, after each turn.
  expect(isCheaperInside(after(169_000, DEAR), CHEAP)).toBe(false);
  expect(isCheaperInside(after(3000, DEAR), CHEAP)).toBe(false);
});

it("goes to the small model where nobody knows a price, or how long the thread is", () => {
  expect(isCheaperInside(after(3000, null), CHEAP)).toBe(false);
  expect(isCheaperInside(after(3000, CHEAP), null)).toBe(false);
  expect(isCheaperInside(after(null, CHEAP), CHEAP)).toBe(false);
});
