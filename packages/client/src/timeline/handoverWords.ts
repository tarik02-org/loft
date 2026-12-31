import type { HandoverOption } from "@loft/domain/Handover";
import { partsOf } from "@loft/domain/Model";
import type { ModelId } from "@loft/domain/Model";
import type * as Thread from "@loft/domain/Thread";
import { spentOf, tokensOf } from "@loft/domain/Usage";

import { dollars, shortTokens, spentLabel } from "@loft/domain/usageWords";
import { hasNothingLeft, inWords } from "@loft/domain/providerWords";
import type { PendingHandover } from "#/timeline/row.ts";

/** `~12K tokens, about $0.04` */
export const takesLabel = ({ tokens, cost }: Pick<HandoverOption, "tokens" | "cost">): string =>
  [`~${shortTokens(tokens)} tokens`, ...(cost === null ? [] : [`about ${dollars(cost)}`])].join(", ");

/** Whom a handover that is not done yet is from, and to whom: `Claude Agent → Pi`. */
export const fromTo = ({ from, engine, because }: Pick<PendingHandover, "from" | "engine" | "because">): string =>
  because === "lost"
    ? `${engine} lost its session`
    : from === undefined || from === engine
      ? engine
      : `${from} → ${engine}`;

/** Of the way that is taken. */
export const takesOf = ({ way, preview }: Pick<PendingHandover, "way" | "preview">): string | undefined => {
  const taken = preview?.options.find(({ id }) => id === way);
  return taken && takesLabel(taken);
};

/** What a handover came to, whatever its way: behind what that says of itself. */
export const cameTo = ({ instead, why, used }: Thread.HandoverItem): ReadonlyArray<string> => [
  ...(instead === undefined ? [] : [`${instead} didn't work${why === undefined ? "" : `: ${inWords(why)}`}`]),
  // Asked, but refused before it took anything.
  ...(used === undefined || tokensOf(spentOf(used)) === 0 ? [] : [spentLabel(spentOf(used))]),
];

/** What can be said of a handover without its way: also where the plugin of that is off. */
export const plainHandover = ({ engine, because, how }: Thread.HandoverItem): string => {
  const goesOn = because === "lost" ? `${engine} lost its session and continues` : `${engine} continues`;
  return `${goesOn} · ${how}`;
};

/** Why something else goes on, by the name of the provider that did not. */
export const couldNot = (model: ModelId, failed: Thread.ItemContent, why: string): string => {
  const { provider } = partsOf(model);
  return "limit" in failed
    ? `${provider} has reached its limit`
    : hasNothingLeft(why)
      ? `${provider} has no usage left`
      : `${provider} couldn't answer`;
};

/** Said where it counts from: with the message after it. */
export const chosenAnew = ({ model, effort, profile, through }: Thread.ChoiceItem) => {
  const plain = `${partsOf(model).name}${through === undefined ? "" : ` through ${through}`}${effort === null ? "" : `, effort ${effort}`}`;
  return profile === undefined
    ? `Continues with ${plain}`
    : `Continues with the profile “${profile}” as it is now: ${plain}`;
};
