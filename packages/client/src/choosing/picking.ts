import { modelFor } from "#/models/modelChoice.ts";
import type { ModelChoice } from "#/models/modelChoice.ts";
import type { EngineId } from "@loft/domain/Engine";
import { partsOf } from "@loft/domain/Model";
import type { Effort, Model, ModelId, Speed } from "@loft/domain/Model";
import { makerOf } from "@loft/domain/modelNames";
import type { Profile } from "@loft/domain/Profile";
import type { Resolved } from "@loft/domain/Settings";
import { contextsOf } from "@loft/domain/howModelsWork";
import type { workFor } from "@loft/domain/howModelsWork";
import { allowedIn, modelCatalog, routesFor, sameAs } from "@loft/domain/whoRuns";
import { usePreferenceSet } from "@loft/plugin/client/view";
import * as SearchWords from "@loft/utils/SearchWords";
import { useState } from "react";

// What a person chooses from, and what a choice comes to: the same beside the message field and on a phone.

export const FAVORITES = "favorites";
export const PROFILES = "profiles";
export const NO_PROFILES: ReadonlyArray<Profile> = [];

/** The same model of several providers is one row, where it is certain that it is the same. */
const keyOf = ({ id, made = id }: Pick<Model, "id" | "made">): string => made;
/** What a person may call one. */
export const namesOf = (one: Model | Profile): ReadonlyArray<string> =>
  "model" in one ? [one.name] : [one.name, one.id];
export const rowOf = (one: Model | Profile): string => ("model" in one ? `profile ${one.id}` : keyOf(one));

/** Whichever provider was chosen: what a model of its row would be run by where nobody chooses comes first. */
export const waysOf = (settings: Resolved, models: ReadonlyArray<Model>, id: ModelId): ReadonlyArray<Model> =>
  routesFor(settings, models, sameAs(models, id)[0]?.id ?? id);

// A harness may give only the model ID, not its maker's full ID. Mark those rows too without merging their routes.
const markKey = ({ vendor, made, id }: Model) => `${vendor}/${makerOf(made ?? partsOf(id).name).name}`;

export function sharedModels(settings: Resolved, models: ReadonlyArray<Model>) {
  const groups = Map.groupBy(allowedIn(settings, models), markKey);
  return (model: Model) => groups.get(markKey(model))?.some(({ engine }) => engine !== model.engine) === true;
}

export interface Picked {
  readonly isShared: (model: Model) => boolean;
  readonly models: ReadonlyArray<Model>;
  readonly profiles: ReadonlyArray<Profile>;
  readonly profile: Profile | undefined;
  readonly settings: Resolved;
  /** The model that is chosen, or that of the profile. */
  readonly current: Model | undefined;
  /** The engine that runs it. */
  readonly agent: EngineId | undefined;
  /** The same model with each engine that may run it, through each provider: the usual way first. */
  readonly ways: ReadonlyArray<Model>;
  /** The one that would if it was not turned off. */
  readonly missed: EngineId | undefined;
  /** How it works there. */
  readonly work: ReturnType<typeof workFor> | undefined;
  readonly byHand: {
    readonly speed?: Speed;
    readonly effort: Effort | null;
    readonly context: number | null;
    readonly cache: number | null;
  };
  readonly efforts: boolean;
  readonly speeds?: boolean;
  readonly agents: boolean;
  readonly contexts: boolean;
  readonly onChange: (choice: ModelChoice) => void;
}

/** How the list is as it opens. */
export interface Opened {
  /** What is searched there. */
  readonly words: string;
  /** What else is chosen there, and is open in it. */
  readonly at?: "level" | "agent";
}
export const USUALLY: Opened = { words: "" };

type Choosing = Omit<Picked, "isShared" | "efforts" | "profiles" | "ways" | "missed" | "work">;

/** What it comes to that somebody chooses a model or a profile, also where no list of them is open. */
export function choosing({
  models: offered,
  profile,
  settings,
  current,
  agent,
  byHand,
  agents,
  contexts,
  onChange,
}: Choosing) {
  /** With the engine that was asked for, and through the provider, as far as these may run the model. */
  const plainly = (
    model: Model,
    wanted: Pick<ModelChoice, "effort" | "speed" | "context" | "cache">,
    by?: Partial<Pick<Model, "engine" | "provider">>,
  ): ModelChoice => {
    const all = waysOf(settings, offered, model.id);
    const own = all.filter(({ engine }) => engine === by?.engine);
    const route = own.find(({ provider }) => provider === by?.provider) ?? own[0] ?? all[0] ?? model;
    const { id, engine } = route;
    return {
      model: id,
      ...(wanted.speed !== undefined &&
      id === current?.id &&
      engine === current.engine &&
      route.speeds?.includes(wanted.speed)
        ? { speed: wanted.speed }
        : {}),
      effort: wanted.effort,
      ...(contexts ? { context: wanted.context ?? null, cache: wanted.cache ?? null } : {}),
      ...(agents ? { engine } : {}),
    };
  };
  /** What runs it now, through whom. */
  const asIs = {
    ...(agent === undefined ? {} : { engine: agent }),
    ...(current === undefined ? {} : { provider: current.provider }),
  };
  /** What was chosen by hand for the one that is there. A profile has an effort of its own. */
  const own = {
    ...(profile === undefined && byHand.speed !== undefined && byHand.speed !== "normal"
      ? { speed: byHand.speed }
      : {}),
    effort: profile === undefined ? byHand.effort : null,
    context: byHand.context,
    cache: byHand.cache,
  };
  /** Of that, what another model or engine has too. */
  const kept = (model: Model) => ({
    ...(own.speed === undefined ? {} : { speed: own.speed }),
    effort: own.effort !== null && model.efforts.includes(own.effort) ? own.effort : null,
    context: own.context !== null && contextsOf(model.facts, undefined).includes(own.context) ? own.context : null,
    cache: own.cache !== null && model.lifetimes?.includes(own.cache) === true ? own.cache : null,
  });
  const pick = (one: Model | Profile) => {
    if ("model" in one) {
      onChange({ model: { profile: one.id }, effort: null });
      return;
    }
    onChange(plainly(one, kept(one)));
  };
  /** Has another engine run the model that is there. */
  const chooseAgent = (id: EngineId) => {
    if (profile === undefined && current !== undefined) {
      onChange(plainly(current, kept(current), { ...asIs, engine: id }));
    }
  };
  return { plainly, kept, own, asIs, pick, chooseAgent };
}

export function usePicking({
  models: offered,
  profiles,
  profile,
  settings,
  current,
  agent,
  ways,
  missed,
  work,
  byHand,
  agents,
  contexts,
  onChange,
  isShared,
  begins = "",
}: Omit<Picked, "efforts"> & { readonly /** What is searched at first. */ begins?: string }) {
  const { plainly, kept, own, asIs, pick, chooseAgent } = choosing({
    models: offered,
    profile,
    settings,
    current,
    agent,
    byHand,
    agents,
    contexts,
    onChange,
  });
  /** Each once, as it is run where nobody chooses. */
  const { routes, same } = modelCatalog(settings, offered);
  const models = routes.map(([first]) => first);
  const providersOf = (model: Model) => new Set(same(model.id).map(({ provider }) => provider));
  const able = [...new Set(ways.map(({ engine }) => engine))];
  const through = [...new Set(ways.filter(({ engine }) => engine === agent).map(({ provider }) => provider))];
  const running = agents && profile === undefined ? current : undefined;
  // A thread may have one that may not run it any more, or none that is there.
  const isAgentAsked = able.length > 1 || missed !== undefined || agent !== able[0];
  const favorites = usePreferenceSet("models/favorites");
  const isFavorite = (model: Model) => same(model.id).some(({ id }) => favorites.has(id));
  const toggleFavorite = (model: Model) => {
    const starredAs = same(model.id).filter(({ id }) => favorites.has(id));
    for (const id of new Set((starredAs.length > 0 ? starredAs : [model]).map((one) => one.id))) {
      favorites.toggle(id);
    }
  };
  const vendors = [...new Set(models.map(({ vendor }) => vendor))].toSorted((one, other) => one.localeCompare(other));
  const severalProviders = new Set(offered.map(({ provider }) => provider)).size > 1;
  const modelOf = ({ model, engine }: Profile) => modelFor(offered, model, engine);
  const [group, setGroup] = useState(() =>
    profile !== undefined ? PROFILES : models.some(isFavorite) || current === undefined ? FAVORITES : current.vendor,
  );
  const [query, setQuery] = useState(begins);
  const [older, setOlder] = useState(false);
  /** How often a tab was chosen. */
  const [visit, setVisit] = useState(0);
  /** With the one there is, which settings may have said in a number of their own. */
  const sizes =
    work === undefined || work.context === null
      ? []
      : [...new Set([...work.contexts, work.context])].toSorted((one, other) => one - other);

  const isChosen = (one: Model | Profile) =>
    "model" in one
      ? one.id === profile?.id
      : profile === undefined && current !== undefined && keyOf(one) === keyOf(current);
  const words = SearchWords.of(query);
  const searching = words.length > 0;
  // With no favorites yet, the first tab shows what a person most likely wants.
  const starred = models.filter(isFavorite);
  const inGroup = searching
    ? models.filter((model) => SearchWords.areIn(`${model.name} ${model.id}`, words))
    : group === FAVORITES
      ? starred.length > 0
        ? starred
        : models.filter(({ superseded }) => !superseded)
      : models.filter(({ vendor }) => vendor === group);
  const folds = !searching && group !== FAVORITES && group !== PROFILES && inGroup.some(({ superseded }) => superseded);
  const isProfiles = !searching && group === PROFILES;
  const shownProfiles = searching
    ? profiles.filter(({ name }) => SearchWords.areIn(name, words))
    : isProfiles
      ? profiles
      : NO_PROFILES;
  const shownModels = isProfiles
    ? []
    : folds && !older
      ? inGroup.filter((model) => !model.superseded || isChosen(model))
      : inGroup;
  const shown = [...shownProfiles, ...shownModels];

  const chooseEffort = (level: Effort) => {
    if (current !== undefined) {
      onChange(plainly(current, { ...own, effort: level === work?.usualEffort ? null : level }, asIs));
    }
  };
  /** These are there where nobody has chosen a profile, which says all of it. */
  const chooseContext = (size: number) => {
    if (running !== undefined) {
      onChange(plainly(running, { ...own, context: size === work?.usualContext ? null : size }, asIs));
    }
  };
  const chooseSpeed = (speed: Speed) => {
    if (current !== undefined && profile === undefined) {
      onChange(plainly(current, { ...own, speed }, asIs));
    }
  };
  const chooseCache = (minutes: number) => {
    if (running !== undefined) {
      onChange(plainly(running, { ...own, cache: minutes === work?.usualCache ? null : minutes }, asIs));
    }
  };
  const chooseThrough = (provider: string) => {
    if (running !== undefined) {
      onChange(plainly(running, kept(running), { ...asIs, provider }));
    }
  };
  const show = (next: string) => {
    setGroup(next);
    setOlder(false);
    setVisit(visit + 1);
    setQuery("");
  };
  return {
    models,
    showEngine: (model: Model) => agents && isShared(model),
    able,
    through,
    running,
    isAgentAsked,
    isFavorite,
    hasFavorites: starred.length > 0,
    toggleFavorite,
    vendors,
    severalProviders,
    providersOf,
    modelOf,
    group,
    query,
    setQuery,
    older,
    setOlder,
    visit,
    sizes,
    isChosen,
    searching,
    isProfiles,
    shownProfiles,
    folds,
    inGroup,
    shown,
    pick,
    chooseEffort,
    chooseSpeed,
    chooseContext,
    chooseCache,
    chooseAgent,
    chooseThrough,
    show,
  };
}
