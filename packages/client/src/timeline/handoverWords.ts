import type { EngineId } from "@loft/domain/Engine";
import type { HandoverOption } from "@loft/domain/Handover";
import { partsOf, vendorOf } from "@loft/domain/Model";
import type { Model, ModelId } from "@loft/domain/Model";
import type * as Thread from "@loft/domain/Thread";
import { spentOf, tokensOf } from "@loft/domain/Usage";

import { dollars, shortTokens, spentLabel } from "@loft/domain/usageWords";
import { hasNothingLeft, inWords } from "@loft/domain/providerWords";
import { EFFORTS, SPEEDS } from "#/models/efforts.ts";
import { modelFor } from "#/models/modelChoice.ts";
import type { Around } from "#/timeline/surroundings.ts";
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

export type ChoiceWord =
  | string
  | { readonly _tag: "Model"; readonly side: "from" | "to"; readonly name: string; readonly vendor: string }
  | { readonly _tag: "Provider"; readonly name: string }
  | { readonly _tag: "Harness"; readonly side: "from" | "to"; readonly name: string; readonly engine: EngineId };

export const choiceLabel = (words: ReadonlyArray<ChoiceWord>) =>
  words.map((word) => (typeof word === "string" ? word : word.name)).join("");

const provider = (name: string): ChoiceWord => ({ _tag: "Provider", name });

export function chosenAnew(
  { model, engine, effort, speed, profile, through }: Thread.ChoiceItem,
  previous: Around["previous"],
  models: ReadonlyArray<Model> = [],
  handoff?: Thread.HandoverItem,
): ReadonlyArray<ChoiceWord> {
  const from = typeof previous === "object" ? previous.model : previous;
  const via = from === undefined ? undefined : partsOf(from);
  const next = partsOf(model);
  const changesProvider =
    via !== undefined && via.provider !== next.provider && via.provider !== "" && next.provider !== "";
  const changesHarness = handoff?.because === "engine";
  const onlyProvider = changesProvider && via.name === next.name && !changesHarness;
  const words: Array<ChoiceWord> = [];
  const show = (side: "from" | "to", id: ModelId, agent: EngineId | undefined) => {
    const { name, provider: route } = partsOf(id);
    const known = modelFor(models, id, agent);
    words.push({ _tag: "Model", side, name: known?.name ?? name, vendor: known?.vendor ?? vendorOf({ id }) });
    const details: Array<ChoiceWord> = [];
    if (changesProvider && !onlyProvider) {
      details.push(provider(route));
    }
    if (agent !== undefined && handoff !== undefined && (changesHarness || side === "to")) {
      if (details.length > 0) {
        details.push(" · ");
      }
      details.push({ _tag: "Harness", side, engine: agent, name: side === "to" ? handoff.engine : agent });
    }
    if (details.length > 0) {
      words.push(" (", ...details, ")");
    }
  };
  const switches = from !== undefined && (from !== model || changesHarness);
  if (switches && !onlyProvider) {
    const routes = models.filter(({ id }) => id === from);
    const agent = typeof previous === "object" ? previous.engine : routes.length === 1 ? routes[0]?.engine : undefined;
    show("from", from, agent);
    words.push(" → ");
  } else if (!switches) {
    words.push(profile === undefined ? "Continues with " : `Continues with the profile “${profile}” as it is now: `);
  }
  show("to", model, engine);
  if (onlyProvider) {
    words.push(" (", provider(via.provider), " → ", provider(next.provider), ")");
  } else if (!changesProvider && through !== undefined) {
    words.push(" through ", provider(through));
  }
  if (switches && profile !== undefined) {
    words.push(` · profile “${profile}”`);
  }
  if (effort !== null) {
    words.push(` · ${EFFORTS[effort]} reasoning`);
  }
  if (speed !== undefined) {
    words.push(` · ${SPEEDS[speed]}`);
  }
  return words;
}
