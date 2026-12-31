import { tokensOf } from "./Usage.ts";
import type { Spent, ThreadUsage } from "./Usage.ts";

const short = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });
const whole = new Intl.NumberFormat("en");
const rates = new Intl.NumberFormat("en", { maximumFractionDigits: 3 });

/** `12.4K` */
export const shortTokens = (count: number): string => short.format(count);
export const allTokens = (count: number): string => whole.format(count);

/** To the cent, and for less than ten of them as far as something is to be seen. */
export function dollars(amount: number): string {
  if (amount === 0) {
    return "$0";
  }
  if (amount < 0.0001) {
    return "<$0.0001";
  }
  return `$${amount >= 0.1 ? amount.toFixed(2) : amount.toPrecision(2).replace(/0+$/, "")}`;
}

/** What a million tokens cost: `$4`, `$2.50`, `$0.075`. */
export const rateOf = (amount: number): string =>
  `$${Number.isInteger(amount) || amount < 0.1 ? rates.format(amount) : amount.toFixed(2)}`;

/** What it cost as far as that is known; never nothing for what nobody knows the price of. */
export function costOf({ cost, unpriced }: Pick<Spent, "cost" | "unpriced">): string {
  if (cost === null) {
    return unpriced > 0 ? "price unknown" : "nothing yet";
  }
  return unpriced > 0 ? `at least ${dollars(cost)}` : dollars(cost);
}

/** `12.4K tokens · $0.21` */
export const spentLabel = (spent: Spent): string => `${shortTokens(tokensOf(spent))} tokens · ${costOf(spent)}`;

/** `$0.21 · 12.4K tokens`, and only the tokens where nobody knows the price. */
export const shortSpent = (spent: Spent): string =>
  [...(spent.cost === null ? [] : [costOf(spent)]), `${shortTokens(tokensOf(spent))} tokens`].join(" · ");

/** Where the tokens went, and how many. */
export const spentParts = (spent: Spent): ReadonlyArray<readonly [name: string, count: string]> => [
  ["Read", allTokens(spent.input + spent.cacheWrite)],
  ...(spent.cacheRead === 0 ? [] : [["Read from the cache", allTokens(spent.cacheRead)] as const]),
  ["Written", allTokens(spent.output)],
  ...(spent.unpriced === 0 ? [] : [["Without a known price", allTokens(spent.unpriced)] as const]),
];
export const spentDetails = (spent: Spent): ReadonlyArray<string> =>
  spentParts(spent).map(([name, count]) => `${name}: ${count}`);

/** Of the size from which on a conversation is summed up: what is left lasts for a few more calls. */
const NEAR = 0.85;

/** What a person should know of how full a thread's context is, also where they do not look; nothing while all is well. */
export function contextNotice({
  context,
  window,
  compactsAt,
  dearerAbove,
}: Pick<ThreadUsage, "context" | "window" | "compactsAt" | "dearerAbove">): string | undefined {
  if (context === null) {
    return undefined;
  }
  if (dearerAbove !== null && context > dearerAbove) {
    return `Above ${shortTokens(dearerAbove)} tokens, where every token costs more`;
  }
  const most = compactsAt ?? window;
  return most !== null && context >= most * NEAR
    ? compactsAt === null
      ? "The context is nearly full"
      : `Will be compacted soon: ${shortTokens(context)} of ${shortTokens(compactsAt)} tokens`
    : undefined;
}
