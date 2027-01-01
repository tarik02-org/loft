import { availableIn } from "./EntityScope.ts";
import type { EntityScope } from "./EntityScope.ts";
import type { EngineId } from "./Engine.ts";
import { partsOf } from "./Model.ts";
import type { Model, ModelId } from "./Model.ts";
import { namedIn } from "./howModelsWork.ts";
import type { Profile } from "./Profile.ts";
import { isMeantByRule } from "./Restriction.ts";
import type { MeantModel, Restriction, Runner } from "./Restriction.ts";
import { allowsModel } from "./Settings.ts";
import type { Resolved, Said, Source } from "./Settings.ts";
import { ZoneId } from "./Zone.ts";
import { isIn } from "./Zones.ts";

// Which engine runs a model in a place, through which provider, and which may: `docs/internals/models.md`.

/** A model as one engine offers it, through one provider. */
type Route = Pick<Model, "id" | "engine" | "made" | "isOff" | "zones">;
/** The same of one that no engine runs, as it makes images. */
type Asked = Omit<Route, "engine"> & Partial<Pick<Route, "engine">>;
type Rules = Pick<Resolved, "providers" | "restrictions"> & Partial<Pick<Resolved, "zone">>;
type AllRules = Rules & Pick<Resolved, "engines">;

/** The widest place that forbids it, as all of them count. */
const forbidding = ({ restrictions }: Rules, route: Asked): Said<Restriction> | undefined => {
  for (const { source, value } of restrictions) {
    const found = value.find(({ models, rule, by }) => {
      // It is about engines, and says nothing of a model that none runs.
      if ("engine" in by && route.engine === undefined) {
        return false;
      }
      const isSo = "engine" in by ? by.engine === route.engine : by.provider === partsOf(route.id).provider;
      return isMeantByRule(models, route) && isSo === (rule === "never");
    });
    if (found !== undefined) {
      return { source, value: found };
    }
  }
  return undefined;
};

/** Whether its provider is for the zone. Where everywhere is meant, that is not asked. */
const isForZone = ({ zone }: Rules, { zones }: Pick<Route, "zones">): boolean =>
  zone === undefined || zone.id === null || zones === undefined || isIn(zones, ZoneId.make(zone.id));

/** What may be used there, of what engines offer, or of what makes images. */
export const allowedIn = <One extends Asked>(settings: Rules, models: ReadonlyArray<One>): ReadonlyArray<One> =>
  models.filter(
    (one) =>
      one.isOff !== true &&
      isForZone(settings, one) &&
      allowsModel(settings, one.id) &&
      forbidding(settings, one) === undefined,
  );

/** Why a thread cannot go on with what it has. */
type Hindrance =
  /** Its provider is turned off, for all places. */
  | { readonly _tag: "Off"; readonly provider: string }
  /** Its provider is not for this zone. */
  | { readonly _tag: "Zone"; readonly provider: string; readonly source: Source }
  | { readonly _tag: "Provider"; readonly provider: string; readonly source: Source | undefined }
  | { readonly _tag: "Restriction"; readonly said: Said<Restriction> };

/** What is known of a model by its ID; no more than that where nobody offers it now. */
const meantBy = (models: ReadonlyArray<Route>, id: ModelId): MeantModel =>
  models.find((one) => one.id === id) ?? { id };

/** `engine` is `null` where nothing was found that may run it. */
export const hindranceOf = (
  settings: Rules,
  models: ReadonlyArray<Route>,
  { model, engine }: { readonly model: ModelId; readonly engine: EngineId | null },
): Hindrance | undefined => {
  const { provider } = partsOf(model);
  if (models.some(({ id, isOff }) => id === model && isOff === true)) {
    return { _tag: "Off", provider };
  }
  if (settings.zone !== undefined && models.some((one) => one.id === model && !isForZone(settings, one))) {
    return { _tag: "Zone", provider, source: settings.zone };
  }
  if (!allowsModel(settings, model)) {
    return { _tag: "Provider", provider, source: settings.providers.get(provider)?.source };
  }
  const { id, made } = meantBy(models, model);
  const own = engine === null ? undefined : { id, engine, ...(made === undefined ? {} : { made }) };
  const routes = own === undefined ? models.filter((one) => one.id === model) : [own];
  const said = routes.map((route) => forbidding(settings, route));
  const [first] = said;
  return first === undefined || said.includes(undefined) ? undefined : { _tag: "Restriction", said: first };
};

/** What is named to run a model, the one that counts first. */
const namedFor = ({ engines }: Pick<Resolved, "engines">, model: MeantModel): ReadonlyArray<Runner> =>
  namedIn(engines, model);

/** The same model of all who provide it, as far as that is certain. */
export const sameAs = <One extends Route>(models: ReadonlyArray<One>, id: ModelId): ReadonlyArray<One> => {
  const { made } = meantBy(models, id);
  return models.filter((one) => one.id === id || (made !== undefined && one.made === made));
};

const throughNamed = <One extends Route>({ providers }: Runner, routes: ReadonlyArray<One>): ReadonlyArray<One> =>
  (providers ?? []).flatMap((provider) => routes.filter((one) => partsOf(one.id).provider === provider));

/** The ways through providers that a person has named for a model there, in their order: one after the other cannot. */
export const namedRoutes = <One extends Route>(
  settings: AllRules,
  models: ReadonlyArray<One>,
  id: ModelId,
): ReadonlyArray<One> => {
  const same = allowedIn(settings, sameAs(models, id));
  const named = namedFor(settings, meantBy(models, id)).flatMap((runner) =>
    throughNamed(
      runner,
      same.filter((one) => one.engine === runner.engine),
    ),
  );
  return [...new Set(named)];
};

/**
 * All ways that a model may be run there, that first which is taken where nobody chooses. Where what is named cannot, the
 * next one does. Where none is named it is `preferred`, and the provider that was asked for, or what came first.
 */
export const routesFor = <One extends Route>(
  settings: AllRules,
  models: ReadonlyArray<One>,
  id: ModelId,
  preferred?: EngineId | null,
): ReadonlyArray<One> => {
  const same = allowedIn(settings, sameAs(models, id));
  const able = [...same.filter((one) => one.id === id), ...same.filter((one) => one.id !== id)];
  const named = namedFor(settings, meantBy(models, id)).flatMap((runner) => {
    const own = able.filter((one) => one.engine === runner.engine);
    return throughNamed(runner, own).concat(own);
  });
  return [...new Set([...named, ...able.filter(({ engine }) => engine === preferred), ...able])];
};

/** The first offer by ID decides which other providers count, even if another harness disagrees. */
export const modelCatalog = <One extends Route>(settings: AllRules, models: ReadonlyArray<One>) => {
  const offers = models.map((model, index) => ({ model, index }));
  const byId = Map.groupBy(offers, ({ model }) => model.id);
  const groups = Map.groupBy(offers, ({ model }) => model.made ?? model.id);
  const same = (id: ModelId): ReadonlyArray<One> => {
    const own = byId.get(id) ?? [];
    const made = own[0]?.model.made;
    if (made === undefined) {
      return own.map(({ model }) => model);
    }
    const others = (groups.get(made) ?? []).filter(({ model }) => model.made === made && model.id !== id);
    return [...own, ...others].toSorted((a, b) => a.index - b.index).map(({ model }) => model);
  };
  const routes = [...groups.values()].flatMap(([one]) => {
    const [first, ...others] = one === undefined ? [] : routesFor(settings, same(one.model.id), one.model.id);
    return first === undefined ? [] : [[first, ...others] as const];
  });
  return { routes, same };
};

/** Each model once, by all ways that it may be run there: that first which is taken where nobody chooses. */
export const eachModel = <One extends Route>(
  settings: AllRules,
  models: ReadonlyArray<One>,
): ReadonlyArray<readonly [One, ...ReadonlyArray<One>]> => modelCatalog(settings, models).routes;

export const profileIn = ({ zone, projectIds }: Resolved, profile: EntityScope): boolean =>
  zone === undefined || zone.id === null
    ? profile.projectId === undefined &&
      (profile.zones === undefined || (profile.zones._tag === "All" && profile.zones.except.length === 0))
    : availableIn(profile, ZoneId.make(zone.id), projectIds);

export const profilesWith = (
  settings: Resolved,
  models: ReadonlyArray<Route>,
  profiles: ReadonlyArray<Profile>,
): ReadonlyArray<Profile> => {
  return profiles.filter(
    (profile) =>
      profileIn(settings, profile) && models.some((one) => one.id === profile.model && one.engine === profile.engine),
  );
};

/** Only lookups by name prefer the nearest profile after a move. Saved IDs still work. */
export const byProfileName = (settings: Resolved, profiles: ReadonlyArray<Profile>) => {
  const named = new Map<string, Profile>();
  const rank = ({ projectId }: Profile) => (projectId === undefined ? -1 : settings.projectIds.indexOf(projectId));
  for (const profile of profiles) {
    const name = profile.name.toLowerCase();
    const other = named.get(name);
    if (other === undefined || rank(profile) > rank(other)) {
      named.set(name, profile);
    }
  }
  return [...named.values()];
};

/** The engines that may run a model there through its own provider, that first which does where nobody chooses. */
export const enginesFor = (
  settings: AllRules,
  models: ReadonlyArray<Route>,
  model: ModelId,
  preferred?: EngineId | null,
): ReadonlyArray<EngineId> => [
  ...new Set(
    routesFor(settings, models, model, preferred)
      .filter(({ id }) => id === model)
      .map(({ engine }) => engine),
  ),
];

/** The engine that would run a model there if it was not turned off: another one does, and people are told. */
export const missedFor = (
  settings: AllRules,
  running: ReadonlyArray<EngineId>,
  model: MeantModel,
): EngineId | undefined => {
  const first = namedFor(settings, model).find(
    ({ engine }) => forbidding(settings, { ...model, engine }) === undefined,
  )?.engine;
  return first === undefined || running.includes(first) ? undefined : first;
};
