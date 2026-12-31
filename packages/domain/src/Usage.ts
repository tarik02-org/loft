import * as Schema from "effect/Schema";

import { Tokens } from "./Engine.ts";
import type { UsageByModel } from "./Engine.ts";

const UNUSED = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 };

/** What models used, together. What costs an unknown amount makes the whole unknown. */
export const addUsed = (total: UsageByModel, more: UsageByModel): UsageByModel => {
  const sum: Record<string, UsageByModel[string]> = { ...total };
  for (const [model, used] of Object.entries(more)) {
    const before = sum[model] ?? UNUSED;
    sum[model] = {
      input: before.input + used.input,
      output: before.output + used.output,
      cacheRead: before.cacheRead + used.cacheRead,
      cacheWrite: before.cacheWrite + used.cacheWrite,
      cost: before.cost === null || used.cost === null ? null : before.cost + used.cost,
    };
  }
  return sum;
};

/** Tokens and what they cost, together. */
export const Spent = Schema.Struct({
  ...Tokens.fields,
  /** In US dollars, of what has a price that is known; `null` if nothing has. */
  cost: Schema.NullOr(Schema.Finite),
  /** Tokens whose price nobody knows: the cost is without them. */
  unpriced: Schema.Finite,
});
export type Spent = typeof Spent.Type;

export const NOTHING_SPENT: Spent = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: null, unpriced: 0 };

export const tokensOf = ({ input, output, cacheRead, cacheWrite }: Tokens): number =>
  input + output + cacheRead + cacheWrite;

export const addSpent = (one: Spent, other: Spent): Spent => ({
  input: one.input + other.input,
  output: one.output + other.output,
  cacheRead: one.cacheRead + other.cacheRead,
  cacheWrite: one.cacheWrite + other.cacheWrite,
  cost: one.cost === null ? other.cost : one.cost + (other.cost ?? 0),
  unpriced: one.unpriced + other.unpriced,
});

/** What was used of all models. */
export const spentOf = (used: UsageByModel): Spent =>
  Object.values(used).reduce(
    (total: Spent, one) => addSpent(total, { ...one, unpriced: one.cost === null ? tokensOf(one) : 0 }),
    NOTHING_SPENT,
  );

/** How full the context of a thread is, and what the thread has cost. */
export const ThreadUsage = Schema.Struct({
  /** How many tokens the conversation takes now; `null` until the model has said it, also after it was summed up. */
  context: Schema.NullOr(Schema.Int),
  /** How many it can take: the model's window, or what it takes in where that is less. */
  window: Schema.NullOr(Schema.Int),
  /** From how many on each one costs more; `null` where none does. */
  dearerAbove: Schema.NullOr(Schema.Int),
  /** From how many on it is summed up; `null` where only the model's refusal says so. */
  compactsAt: Schema.NullOr(Schema.Int),
  /** Whether a person can have it summed up now. */
  canCompact: Schema.Boolean,
  /**
   * From when on it is summed up before the next message of a person, unless they want it whole, as the provider has
   * forgotten it by then. In milliseconds since the epoch; `null` for never.
   */
  sumsUpFirstFrom: Schema.NullOr(Schema.Finite),
  /** Without what is shared. */
  total: Spent,
  subagents: Spent,
});
export type ThreadUsage = typeof ThreadUsage.Type;
