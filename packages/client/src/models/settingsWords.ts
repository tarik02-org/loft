import type { Limit, ModelSettings } from "@loft/domain/ModelSettings";
import { whichInWords } from "@loft/domain/Restriction";
import type { Names } from "@loft/domain/Restriction";

import { EFFORTS } from "#/models/efforts.ts";
import { lifetimeInWords } from "#/models/lifetimes.ts";
import { shortTokens } from "@loft/domain/usageWords";

/** What settings say of how models work, each thing in a few words. */
export const settingsInWords = ({
  effort,
  context,
  cache,
  subagentCache,
  options = {},
}: ModelSettings): ReadonlyArray<string> => {
  const count = Object.values(options).reduce((sum, one) => sum + Object.keys(one).length, 0);
  return [
    ...(effort === undefined ? [] : [`Reasoning ${EFFORTS[effort]}`]),
    ...(context === undefined ? [] : [`Context ${shortTokens(context)}`]),
    ...(cache === undefined ? [] : [`Cache ${lifetimeInWords(cache)}`]),
    ...(subagentCache === undefined ? [] : [`Subagent cache ${lifetimeInWords(subagentCache)}`]),
    ...(count === 0 ? [] : [count === 1 ? "1 option" : `${count} options`]),
  ];
};

/** `All GPT models with at most 272K of context`. */
export const limitInWords = ({ models, most }: Limit, names: Pick<Names, "model">): string =>
  `${whichInWords(models, names)} with ${
    "effort" in most
      ? most.effort === "off"
        ? "no reasoning"
        : `at most ${EFFORTS[most.effort]} reasoning`
      : `at most ${shortTokens(most.context)} of context`
  }`;
