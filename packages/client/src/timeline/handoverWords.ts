import { RECORD } from "@loft/domain/Handover";
import type { HandoverOption } from "@loft/domain/Handover";
import { partsOf } from "@loft/domain/Model";
import type { Model, ModelId } from "@loft/domain/Model";
import type * as Thread from "@loft/domain/Thread";
import { spentOf, tokensOf } from "@loft/domain/Usage";

import { dollars, shortTokens, spentLabel } from "@loft/domain/usageWords";
import { hasNothingLeft, inWords } from "@loft/domain/providerWords";
import { EFFORTS } from "#/models/efforts.ts";
import { modelFor } from "#/models/modelChoice.ts";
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
export const plainHandover = ({ engine, because, how, way }: Thread.HandoverItem, choice?: string): string => {
  const goesOn = because === "lost" ? `${engine} lost its session and continues` : `${engine} continues`;
  if (choice === undefined) {
    return `${goesOn} · ${how}`;
  }
  return `${goesOn} with ${choice}${way === RECORD ? "" : ` · ${how}`}`;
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
export const chosenAnew = (
  { model, engine, effort, profile, through }: Thread.ChoiceItem,
  models: ReadonlyArray<Model> = [],
) => {
  const name = modelFor(models, model, engine)?.name ?? partsOf(model).name;
  const plain = `${name}${through === undefined ? "" : ` through ${through}`}${effort === null ? "" : ` · ${EFFORTS[effort]} reasoning`}`;
  return profile === undefined ? plain : `the profile “${profile}” as it is now: ${plain}`;
};
