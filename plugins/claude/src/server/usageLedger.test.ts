import { ModelId } from "@loft/domain/Model";
import type { Price } from "@loft/domain/Model";
import { expect, it } from "vite-plus/test";

import { HOUR, makeUsageLedger } from "./usageLedger.ts";
import type { LedgerOptions, Priced } from "./usageLedger.ts";

const [OPUS, HAIKU] = [ModelId.make("pier/opus"), ModelId.make("pier/haiku")];
/** Dollars for a million of each. */
const PRICE: Price = { input: 4, output: 20, cacheRead: 1, cacheWrite: 5, tiers: [] };
const MILLION = 1_000_000;

const ledger = (more: Partial<LedgerOptions> = {}, price: Price | null = PRICE) =>
  makeUsageLedger({ model: (fallback): Priced => ({ id: fallback === undefined ? OPUS : HAIKU, price }), ...more });
const totals = (input: number, output = 0, written = 0) => ({
  opus: {
    inputTokens: input,
    outputTokens: output,
    cacheReadInputTokens: 0,
    cacheCreationInputTokens: written,
  },
});
const used = (input: number, output: number, cost: number | null, cacheWrite = 0) => ({
  input,
  output,
  cacheRead: 0,
  cacheWrite,
  cost,
});
/** One request with its answer. */
const ask = (counts: ReturnType<typeof ledger>, input: number, output: number, outcome: string | null = "end_turn") => {
  counts.asked({ input });
  counts.answers({ output }, outcome);
  return counts.answered();
};

it("counts each request once, also where the program says at the end what all of them took", () => {
  const counts = ledger();
  expect(ask(counts, MILLION, MILLION)).toMatchObject({
    isWhole: true,
    work: { model: OPUS, outcome: "end_turn", used: used(MILLION, MILLION, 24) },
  });
  counts.total(totals(MILLION, MILLION));
  expect(counts.paid()).toEqual({ used: { models: { [OPUS]: used(MILLION, MILLION, 24) }, context: 2 * MILLION } });
  // What is paid is not owed any more.
  expect(counts.paid()).toEqual({});
});

it("counts what nothing else tells of, such as a summary, from the totals of the program", () => {
  const counts = ledger();
  ask(counts, 100, 0);
  counts.total(totals(100 + MILLION));
  const { models } = counts.paid().used ?? { models: {} };
  expect(models[OPUS]).toMatchObject({ input: 100 + MILLION });
  expect(models[OPUS]?.cost).toBeCloseTo(4.0004, 8);
  counts.total(totals(100 + MILLION));
  expect(counts.paid()).toEqual({});
});

it("goes on from what the session has counted before, and never below nothing", () => {
  const counts = ledger({ before: totals(500) });
  counts.total(totals(600));
  expect(counts.paid().used?.models[OPUS]).toMatchObject({ input: 100 });
  // One that lost a part of its record counts on from less.
  counts.total(totals(50));
  expect(counts.paid()).toEqual({});
  counts.total(totals(70));
  expect(counts.paid().used?.models[OPUS]).toMatchObject({ input: 20 });
});

it("tells with the next event what one before it had no event for", () => {
  const before = ledger();
  ask(before, 10, 1);
  const counts = ledger({ owes: before.owed() });
  ask(counts, 5, 1);
  expect(counts.paid().used).toMatchObject({ models: { [OPUS]: { input: 15, output: 2 } }, context: 6 });
});

it("does not count a request that broke off, and measures it as one that failed", () => {
  const counts = ledger({ now: () => 7 });
  expect(ask(counts, 10, 1, null)).toMatchObject({ isWhole: false, work: { from: 7, to: 7, outcome: "error" } });
  expect(counts.paid()).toEqual({});
  expect(counts.answered()).toBeUndefined();
  // The program has counted it.
  counts.total(totals(10, 1));
  expect(counts.paid().used?.models[OPUS]).toMatchObject({ input: 10, output: 1 });
});

it("counts for the model that answered in place of the first, until the turn ends", () => {
  const counts = ledger();
  counts.fallsBackTo("haiku");
  ask(counts, 10, 1);
  counts.turnEnded();
  ask(counts, 20, 1);
  expect(Object.keys(counts.paid().used?.models ?? {})).toEqual([HAIKU, OPUS]);
});

it("says of no unknown price that it is nothing, and takes the price of a call's own size", () => {
  const unknown = ledger({}, null);
  ask(unknown, 10, 1);
  expect(unknown.paid().used?.models[OPUS]).toMatchObject({ cost: null });
  const dear = ledger({}, { ...PRICE, tiers: [{ ...PRICE, above: 200_000, input: 8 }] });
  ask(dear, 100_000, 0);
  ask(dear, 100_000, 0);
  // Together they would be a large one.
  expect(dear.paid().used?.models[OPUS]?.cost).toBeCloseTo(0.8, 8);
  ask(dear, MILLION, 0);
  expect(dear.paid().used?.models[OPUS]?.cost).toBeCloseTo(8, 8);
});

it("counts what is kept for an hour at twice the price of what is not kept, also in what only the totals tell", () => {
  const counts = ledger();
  counts.asked({ cacheWrite: MILLION, forHour: MILLION }, HOUR);
  counts.answers(undefined, "end_turn");
  expect(counts.answered()?.work).toMatchObject({ keptUntil: HOUR, used: used(0, 0, 8, MILLION) });
  counts.paid();
  counts.total(totals(0, 0, 2 * MILLION));
  expect(counts.paid().used?.models[OPUS]).toEqual(used(0, 0, 8, MILLION));
});

it("tells of a question beside the conversation with its answer, and not once more", () => {
  const counts = ledger();
  ask(counts, 10, 0);
  counts.paid();
  expect(counts.beside(totals(10))).toEqual({});
  expect(counts.beside(totals(30))).toMatchObject({ [OPUS]: { input: 20 } });
  counts.total(totals(30));
  expect(counts.paid()).toEqual({});
});

it("knows how large the conversation is after a summary, though nothing was asked", () => {
  const counts = ledger();
  counts.summedUp(1234);
  expect(counts.paid()).toEqual({ used: { models: {}, context: 1234 } });
  counts.kept({ input: 5, output: 2 });
  expect(counts.paid().used).toMatchObject({ models: { [OPUS]: { input: 5, output: 2 } }, context: 7 });
});
