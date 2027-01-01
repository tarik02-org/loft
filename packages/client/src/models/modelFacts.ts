import { SPEEDS } from "#/models/efforts.ts";
import type { Model, Price } from "@loft/domain/Model";

import { rateOf, shortTokens } from "@loft/domain/usageWords";

/** Something to know of a model, in two words and what it is. */
export interface Fact {
  readonly label: string;
  readonly value: string;
}

/** For a million tokens. */
export const rateLabel = ({ input, output }: Pick<Price, "input" | "output">) =>
  `${rateOf(input)} in, ${rateOf(output)} out`;

/** What helps to choose between models. What nobody knows is left out, but for the price, which one would miss. */
export const factsOf = ({ facts: { window, longestAnswer, takes, price, speedPrices }, speeds, provider }: Model) => {
  const known: ReadonlyArray<Fact | false> = [
    window !== null && { label: "Context", value: `${shortTokens(window)} tokens` },
    longestAnswer !== null && { label: "Longest answer", value: `${shortTokens(longestAnswer)} tokens` },
    takes?.includes("image") === false && { label: "Images", value: "Not supported" },
    { label: "Per 1M tokens", value: price === null ? "Price unknown" : rateLabel(price) },
    ...(price === null
      ? []
      : price.tiers.map((tier) => ({ label: `Above ${shortTokens(tier.above)}`, value: rateLabel(tier) }))),
    ...(speeds ?? []).flatMap((speed) => {
      const rate = speed === "normal" ? undefined : speedPrices?.[speed];
      return rate === undefined ? [] : [{ label: SPEEDS[speed], value: rateLabel(rate) }];
    }),
    { label: "From", value: provider },
  ];
  return known.filter((fact) => fact !== false);
};
