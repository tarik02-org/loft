import type { Usage } from "@loft/domain/Engine";
import { callCost } from "@loft/domain/Model";
import type { ModelId, Price } from "@loft/domain/Model";
import { addUsed, tokensOf } from "@loft/domain/Usage";
import type { Used, Work } from "@loft/engine/Engine";

import type { Totals } from "./said.ts";

export const HOUR = 3_600_000;

interface Tokens extends Omit<Usage, "cost"> {
  /** Of `cacheWrite`, what is kept for an hour. */
  readonly forHour: number;
}
const NONE: Tokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, forHour: 0 };
const add = (one: Tokens, other: Tokens): Tokens => ({
  input: one.input + other.input,
  output: one.output + other.output,
  cacheRead: one.cacheRead + other.cacheRead,
  cacheWrite: one.cacheWrite + other.cacheWrite,
  forHour: one.forHour + other.forHour,
});
/** What is left of a total. A session that lost a part of its record counts on from less than was told. */
const without = (all: Tokens, told: Tokens): Tokens => ({
  input: Math.max(0, all.input - told.input),
  output: Math.max(0, all.output - told.output),
  cacheRead: Math.max(0, all.cacheRead - told.cacheRead),
  cacheWrite: Math.max(0, all.cacheWrite - told.cacheWrite),
  forHour: Math.max(0, all.forHour - told.forHour),
});

const totalOf = (totals: Totals): Tokens =>
  Object.values(totals)
    .map((one) => ({
      input: one.inputTokens,
      output: one.outputTokens,
      cacheRead: one.cacheReadInputTokens,
      cacheWrite: one.cacheCreationInputTokens,
      forHour: 0,
    }))
    .reduce(add, NONE);

/** Loft's word for a model, and what it costs, if Loft knows. */
export interface Priced {
  readonly id: ModelId;
  readonly price: Price | null;
}
/** Anthropic asks twice for a token that is kept for an hour what it asks for one that is not kept. */
const costOf = ({ forHour, ...tokens }: Tokens, price: Price | null): number | null => {
  if (price === null) {
    return null;
  }
  const share = tokens.cacheWrite === 0 ? 0 : Math.min(1, forHour / tokens.cacheWrite);
  const mixed = <Rates extends Usage | Price | Price["tiers"][number]>(rates: Rates): Rates => ({
    ...rates,
    cacheWrite: rates.cacheWrite * (1 - share) + 2 * rates.input * share,
  });
  return callCost(tokens, { ...mixed(price), tiers: price.tiers.map(mixed) });
};
const usageOf = ({ forHour: _forHour, ...tokens }: Tokens, cost: number | null): Usage => ({ ...tokens, cost });

/** What was used and is told with the next event that can have it. */
export interface Owed {
  readonly models: Used["models"];
  readonly context: number | undefined;
}
const NOTHING_OWED: Owed = { models: {}, context: undefined };

export interface LedgerOptions {
  /** Which model works, by the provider's name for a fallback. */
  readonly model: (fallback: string | undefined) => Priced;
  /** What the session has counted before. */
  readonly before?: Totals;
  /** What one before this one had no event for any more. */
  readonly owes?: Owed;
  readonly now?: () => number;
}

/** Counts what requests to the model take, and what of that is still to be told. */
export const makeUsageLedger = ({ model, before = {}, owes = NOTHING_OWED, now = () => 0 }: LedgerOptions) => {
  let fallback: string | undefined;
  /** The one that is answered now. */
  let request: { readonly from: number; readonly tokens: Tokens; readonly outcome: string | undefined } | undefined;
  /** Of requests that were seen, and of all that the program knows of, which are more. */
  let seen = totalOf(before);
  let owed = owes;
  /** For how long the provider keeps the conversation, as it said last: it says so where it has put more into it. */
  let keepsFor: number | undefined;

  const owe = (tokens: Tokens, context: number | undefined) => {
    const { id, price } = model(fallback);
    owed = {
      models:
        tokensOf(tokens) === 0 ? owed.models : addUsed(owed.models, { [id]: usageOf(tokens, costOf(tokens, price)) }),
      context: context ?? owed.context,
    };
  };

  return {
    fallsBackTo: (name: string): void => {
      fallback = name;
    },
    asked: (usage: Partial<Tokens>, keeps?: number): void => {
      keepsFor = keeps ?? keepsFor;
      request = { from: now(), tokens: { ...NONE, ...usage }, outcome: undefined };
    },
    answers: (usage: Partial<Tokens> | undefined, outcome: string | null): void => {
      if (request !== undefined) {
        request = { ...request, tokens: { ...request.tokens, ...usage }, outcome: outcome ?? undefined };
      }
    },
    /** The request is over. Answers what is measured of it, and whether the model has come to an end with it. */
    answered: (): { readonly work: Work; readonly isWhole: boolean } | undefined => {
      if (request === undefined) {
        return undefined;
      }
      const { from, tokens, outcome } = request;
      request = undefined;
      if (outcome !== undefined) {
        seen = add(seen, tokens);
        owe(tokens, tokensOf(tokens));
      }
      const { id, price } = model(fallback);
      const used = usageOf(tokens, costOf(tokens, price));
      return {
        work: {
          _tag: "ModelCall",
          model: id,
          from,
          to: now(),
          outcome: outcome ?? "error",
          used,
          ...(keepsFor === undefined || outcome === undefined ? {} : { keptUntil: from + keepsFor }),
        },
        isWhole: outcome !== undefined,
      };
    },
    /** Of an answer that was kept, with how much it was. */
    kept: (usage: Partial<Tokens>): void => {
      const tokens = { ...NONE, ...usage };
      owe(tokens, tokensOf(tokens));
    },
    /** How much the conversation is now, though nothing was asked. */
    summedUp: (context: number | undefined): void => {
      owe(NONE, context);
    },
    /** All that the program knows of. What nothing else tells of is such as a summary, so it is nearly always one call. */
    total: (totals: Totals): void => {
      const all = totalOf(totals);
      const rest = without(all, seen);
      // Of these it does not say for how long, but asks for all of the conversation in the same way.
      owe({ ...rest, forHour: keepsFor === HOUR ? rest.cacheWrite : 0 }, undefined);
      seen = all;
    },
    /** What a question beside the conversation took, while nothing else was asked: it is told with its answer. */
    beside: (totals: Totals): Used["models"] => {
      const all = totalOf(totals);
      const rest = without(all, seen);
      seen = all;
      const { id, price } = model(fallback);
      return tokensOf(rest) === 0 ? {} : { [id]: usageOf(rest, costOf(rest, price)) };
    },
    turnEnded: (): void => {
      fallback = undefined;
      request = undefined;
    },
    /** What is owed goes with an event. */
    paid: (): { readonly used?: Used } => {
      const { models, context } = owed;
      if (Object.keys(models).length === 0 && context === undefined) {
        return {};
      }
      owed = NOTHING_OWED;
      return { used: { models, ...(context === undefined ? {} : { context }) } };
    },
    owed: () => owed,
  };
};
