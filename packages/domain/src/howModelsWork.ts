import type * as Schema from "effect/Schema";

import type { EngineId } from "./Engine.ts";
import { dearerAbove, Effort, roomOf } from "./Model.ts";
import type { Model, ModelFacts } from "./Model.ts";
import type { ModelSettings } from "./ModelSettings.ts";
import { LEAST_DEARER } from "./Profile.ts";
import { ANY_MODEL, isMeant, isMeantByRule, whichOf } from "./Restriction.ts";
import type { MeantModel } from "./Restriction.ts";
import type { Resolved, Said, Source } from "./Settings.ts";

// How a model works in a place where nobody chooses, and what may be chosen: `docs/internals/models.md`.

type Facts = Pick<ModelFacts, "window" | "longestInput" | "price">;
type Chosen<Value> = Value | null | undefined;

/**
 * What places say of a model, what counts first in front: the narrowest place, and in one place what is said of the model
 * itself before what is said of its family. What is said of any other comes after all of that.
 */
const wordsFor = <Value>(
  said: ReadonlyArray<Said<Readonly<Record<string, Value>>>>,
  model: MeantModel,
): { readonly own: ReadonlyArray<Value>; readonly any: ReadonlyArray<Value> } => {
  const narrowest = said.toReversed();
  // By its ID through one provider alone, and then by whose it is.
  const names: ReadonlyArray<string> = [model.id, whichOf(model)];
  const rank = (which: string) => (names.includes(which) ? names.indexOf(which) : names.length);
  return {
    own: narrowest.flatMap(({ value }) =>
      Object.entries(value)
        .filter(([which]) => which !== ANY_MODEL && isMeant(which, model))
        .toSorted(([one], [other]) => rank(one) - rank(other))
        .map(([, word]) => word),
    ),
    any: narrowest.flatMap(({ value }) => value[ANY_MODEL] ?? []),
  };
};
/** The same, where a word for any other counts only if no place speaks of the model. */
export const namedIn = <Value>(
  said: ReadonlyArray<Said<Readonly<Record<string, Value>>>>,
  model: MeantModel,
): ReadonlyArray<Value> => {
  const { own, any } = wordsFor(said, model);
  return own.length > 0 ? own : any;
};

/** What settings say of a model on an engine, each thing by itself: the first word that has something of it. */
export const usualFor = (
  { modelSettings }: Pick<Resolved, "modelSettings">,
  model: MeantModel,
  engine: EngineId | null | undefined,
): Omit<ModelSettings, "options"> & { readonly options: Readonly<Record<string, Schema.Json>> } => {
  const { own, any } = wordsFor(modelSettings, model);
  const words = [...own, ...any];
  const effort = words.find((word) => word.effort !== undefined)?.effort;
  const context = words.find((word) => word.context !== undefined)?.context;
  const cache = words.find((word) => word.cache !== undefined)?.cache;
  const subagentCache = words.find((word) => word.subagentCache !== undefined)?.subagentCache;
  return {
    ...(effort === undefined ? {} : { effort }),
    ...(context === undefined ? {} : { context }),
    ...(cache === undefined ? {} : { cache }),
    ...(subagentCache === undefined ? {} : { subagentCache }),
    // The first word is laid on last.
    options: Object.assign({}, ...words.toReversed().map(({ options = {} }) => (engine ? options[engine] : undefined))),
  };
};

/** The lowest of all places, with the one that says it. */
interface Limits {
  readonly effort?: Said<Effort>;
  readonly context?: Said<number>;
}
export const limitsFor = ({ limits }: Pick<Resolved, "limits">, model: MeantModel): Limits => {
  const found: { effort?: Said<Effort>; context?: Said<number> } = {};
  for (const { source, value } of limits) {
    for (const { models, most } of value) {
      if (!isMeantByRule(models, model)) {
        continue;
      }
      if ("effort" in most) {
        if (found.effort === undefined || heightOf(most.effort) < heightOf(found.effort.value)) {
          found.effort = { source, value: most.effort };
        }
      } else if (found.context === undefined || most.context < found.context.value) {
        found.context = { source, value: most.context };
      }
    }
  }
  return found;
};

const heightOf = (effort: Effort): number => Effort.literals.indexOf(effort);

/** From the lowest: a provider may name them in any order. */
const fromLowest = (efforts: ReadonlyArray<Effort>): ReadonlyArray<Effort> =>
  efforts.toSorted((one, other) => heightOf(one) - heightOf(other));

/** Those that may be chosen, from the lowest. The lowest of a model may be, however low the limit is: it can do no less. */
export const effortsWithin = (offered: ReadonlyArray<Effort>, limit: Effort | undefined): ReadonlyArray<Effort> => {
  const efforts = fromLowest(offered);
  const within = limit === undefined ? efforts : efforts.filter((one) => heightOf(one) <= heightOf(limit));
  return within.length > 0 ? within : efforts.slice(0, 1);
};

/** What of these, which go from the lowest, comes to what was wanted: that, or the next below it, or the lowest. */
const nextBelow = (efforts: ReadonlyArray<Effort>, wanted: Effort): Effort | undefined =>
  efforts.findLast((one) => heightOf(one) <= heightOf(wanted)) ?? efforts[0];

/** How long a model thinks: as was chosen, as settings say, or as is usual for it, and not beyond a limit. */
export const effortFor = (
  { efforts, defaultEffort }: Pick<Model, "efforts" | "defaultEffort">,
  chosen: Chosen<Effort>,
  usual: Chosen<Effort>,
  limit: Effort | undefined,
): Effort => nextBelow(effortsWithin(efforts, limit), chosen ?? usual ?? defaultEffort) ?? defaultEffort;

/** The size from which on tokens cost more, if it is worth staying below it, and the model takes in more. */
export const cheapContextOf = ({ price, ...facts }: Facts): number | null => {
  const cheap = dearerAbove(price, LEAST_DEARER);
  const room = roomOf(facts);
  return cheap === null || (room !== null && cheap >= room) ? null : cheap;
};

/**
 * How much of the window is used, in tokens: as was chosen, as settings say, or up to where tokens cost more, and not
 * beyond a limit. `null` where nobody knows how large the window is, and nobody says anything.
 */
export const contextFor = (
  facts: Facts,
  chosen: Chosen<number>,
  usual: Chosen<number>,
  limit: number | undefined,
): number | null => {
  const room = roomOf(facts);
  const sizes = [chosen ?? usual ?? cheapContextOf(facts), room, limit].filter((size) => typeof size === "number");
  return sizes.length === 0 ? null : Math.min(...sizes);
};

/** Sizes that are worth a choice of their own, below all of a window. */
const STEPS = [200_000, 400_000];
/** Those to choose from for a model, the smallest first; none where nobody knows how large its window is. */
export const contextsOf = (facts: Facts, limit: number | undefined): ReadonlyArray<number> => {
  const room = roomOf(facts);
  if (room === null) {
    return [];
  }
  const cheap = cheapContextOf(facts);
  const all = [...(cheap === null ? [] : [cheap]), ...STEPS.filter((step) => step > (cheap ?? 0) && step < room), room];
  const within = limit === undefined ? all : all.filter((size) => size <= limit);
  // A limit between two of them is one itself.
  return limit === undefined || limit >= room || within.includes(limit) ? within : [...within, limit];
};

/** How often dearer the tokens that a model takes in are in a conversation of that size: `null` for no more than usual. */
export const dearerAt = ({ price }: Pick<ModelFacts, "price">, context: number): number | null => {
  const tier = price?.tiers.findLast(({ above }) => context > above);
  const times = tier === undefined || price === null || price.input === 0 ? 1 : tier.input / price.input;
  return times > 1 ? Math.round(times * 10) / 10 : null;
};

/** In minutes. An agent waits for a person, and a subagent for nobody. */
const USUAL_LIFETIMES = { agent: 60, subagent: 5 } as const;

/** For how long the provider keeps what the model has read: what was wanted, or the next below it; `null` without a choice. */
const lifetimeFor = (lifetimes: ReadonlyArray<number>, wanted: number): number | null =>
  lifetimes.length < 2 ? null : (lifetimes.findLast((one) => one <= wanted) ?? lifetimes[0] ?? null);

/** What a person or a thread has chosen for a model; without a word it is as settings say. */
interface ChosenWork {
  readonly effort?: Effort | null | undefined;
  readonly context?: number | null | undefined;
  readonly cache?: number | null | undefined;
}

/** How a model works in a place, and what else could be chosen there. */
export const workFor = (
  settings: Pick<Resolved, "modelSettings" | "limits">,
  model: Pick<Model, "id" | "made" | "efforts" | "defaultEffort" | "facts" | "lifetimes">,
  engine: EngineId | null | undefined,
  chosen: ChosenWork,
  isSubagent = false,
) => {
  const { facts, lifetimes = [] } = model;
  const usual = usualFor(settings, model, engine);
  const limits = limitsFor(settings, model);
  const [highest, largest] = [limits.effort?.value, limits.context?.value];
  // Of one that nobody knows anything of, only a person says that it thinks.
  const able = facts.efforts === null ? { efforts: Effort.literals, defaultEffort: model.defaultEffort } : model;
  const said = facts.efforts === null ? undefined : usual.effort;
  const wanted = chosen.effort ?? said;
  const isLacked =
    facts.efforts !== null &&
    typeof wanted === "string" &&
    !model.efforts.includes(wanted) &&
    (highest === undefined || heightOf(wanted) <= heightOf(highest));
  const usualCache = isSubagent
    ? (usual.subagentCache ?? USUAL_LIFETIMES.subagent)
    : (usual.cache ?? USUAL_LIFETIMES.agent);
  return {
    effort: effortFor(able, chosen.effort, said, highest),
    /** What was wanted, if it is not that because the model does not have it where it runs. */
    lacked: isLacked ? wanted : undefined,
    usualEffort: effortFor(able, undefined, said, highest),
    efforts: effortsWithin(model.efforts, highest),
    context: contextFor(facts, chosen.context, usual.context, largest),
    usualContext: contextFor(facts, undefined, usual.context, largest),
    contexts: contextsOf(facts, largest),
    cache: lifetimeFor(lifetimes, chosen.cache ?? usualCache),
    usualCache: lifetimeFor(lifetimes, usualCache),
    options: usual.options,
    limits,
  };
};

/** Why something else is taken than was chosen, for a person. */
export const limitedBy = (source: Source): string =>
  source.kind === "global" ? "the general settings" : `the ${source.kind} ${source.name}`;
