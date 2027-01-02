import { partsOf, runsAgents } from "@loft/domain/Model";
import type { ModelId } from "@loft/domain/Model";
import { asked, makeAtomically, orDieAway } from "@loft/database/Store";
import type { DatabaseAway } from "@loft/database/Store";
import { NotFound, Rejected } from "@loft/domain/error";
import * as Provider from "@loft/domain/Provider";
import { usualMarkOf } from "@loft/domain/serviceMarks";
import type { ThreadId } from "@loft/domain/Thread";
import { ALL_ZONES } from "@loft/domain/Zones";
import type { Zones } from "@loft/domain/Zones";
import { NO_TURN_LIMITS } from "@loft/domain/TurnSlot";
import type { TurnLimits } from "@loft/domain/TurnSlot";
import type { ModelCatalog } from "@loft/plugin/server/ModelCatalog";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as HttpClient from "effect/http/HttpClient";

import { NoRedirects } from "../site/askOnce.ts";
import { Changes } from "../changes/Changes.ts";
import { HarnessStore } from "./HarnessStore.ts";
import { HarnessStoreLive } from "./HarnessStoreLive.ts";
import { listModels, probeModel } from "./ask.ts";
import type { ProviderProblem } from "./ask.ts";
import { makeModelsOffered } from "./modelsOffered.ts";
import { headersOver, makeProviderKeys } from "./providerKeys.ts";
import type { KnownProvider } from "./providerKeys.ts";
import { Providers } from "./Providers.ts";
import { ProviderStore } from "./ProviderStore.ts";
import type { ListedModel, ListedProvider, StoredProvider } from "./ProviderStore.ts";
import { ProviderStoreLive } from "./ProviderStoreLive.ts";

/** What somebody wants, but as it is `now` where they left it as it was. */
const unlessLeft = <A>(wanted: A, before: A | undefined, now: A | undefined): A =>
  now !== undefined && wanted === before ? now : wanted;

export const makeProviders = Effect.fn("makeProviders")(function* () {
  const store = yield* ProviderStore;
  const harnesses = yield* HarnessStore;
  const atomically = yield* makeAtomically();
  const keys = yield* makeProviderKeys();
  const provideHttp = Effect.provideService(HttpClient.HttpClient, yield* HttpClient.HttpClient);
  const { tell } = yield* Changes;
  const { find: findKnown, catalogs, presets, usualAt, modelsOf, offeredBy } = makeModelsOffered();

  /** Those of people, and those of variables whose names nobody has taken. */
  const withVariables = (providers: ReadonlyArray<ListedProvider>) => {
    const ofVariables = keys.variables
      .filter(({ name }) => !providers.some((one) => one.name === name))
      .map(({ variable, name, baseUrl, protocol }): KnownProvider => ({
        name,
        baseUrl,
        protocol,
        credential: null,
        ownsKey: false,
        headers: null,
        headerNames: [],
        offersAll: true,
        variable,
        models: usualAt(baseUrl),
        isBroken: false,
      }));
    return [...ofVariables, ...providers.map((one): KnownProvider => Object.assign({ variable: null }, one))];
  };
  const known = Effect.map(asked(store.list), ({ providers, models }) => ({
    providers: withVariables(providers),
    models,
  }));

  const find = Effect.fnUntraced(function* (name: Provider.ProviderName) {
    const { providers, models } = yield* known;
    const one = providers.find((provider) => provider.name === name);
    return one === undefined ? yield* new NotFound({ entity: "Provider", id: name }) : { one, models };
  });
  /** A service, or a program that somebody has signed in to. */
  const mustBeThere = Effect.fnUntraced(function* (name: string) {
    return (yield* known).providers.some((one) => one.name === name) || (yield* asked(harnesses.has(name)))
      ? undefined
      : yield* new NotFound({ entity: "Provider", id: name });
  });
  const described = (one: KnownProvider, models: ReadonlyArray<ListedModel>): Provider.Provider => ({
    name: one.name,
    baseUrl: one.baseUrl,
    protocol: one.protocol,
    credential: one.credential,
    ownsKey: one.ownsKey,
    headers: one.headerNames,
    offersAll: one.offersAll,
    variable: one.variable,
    models: modelsOf(one, models),
    ...(one.isBroken ? { isBroken: true } : {}),
  });
  const get = (name: Provider.ProviderName) => Effect.map(find(name), ({ one, models }) => described(one, models));

  const save = Effect.fn("Providers.save")(function* (name: Provider.ProviderName, input: Provider.SaveProvider) {
    const isIt = (one: StoredProvider) => one.name === name;
    const before = (yield* asked(store.list)).providers.find(isIt);
    const headersBefore = yield* keys.headersOf(before);
    const unknown = input.headers.find(
      (header) => header.value === undefined && headersBefore[header.name] === undefined,
    );
    if (unknown !== undefined) {
      return yield* new Rejected({ reason: { _tag: "Invalid" }, detail: `The header ${unknown.name} needs a value` });
    }
    const unavailable = ({ detail }: ProviderProblem) => new Provider.ProviderUnavailable({ provider: name, detail });
    const key = yield* Effect.catchTag(
      keys.choose(input.key, before?.credential ?? null),
      "ProviderProblem",
      unavailable,
    );
    const baseUrl = input.baseUrl.replace(/\/+$/, "");
    if (!URL.canParse(baseUrl)) {
      return yield* new Rejected({ reason: { _tag: "Invalid" }, detail: `${baseUrl} isn't an address` });
    }
    const headers = headersOver(input.headers, headersBefore, headersBefore);
    const listed = yield* listModels({ baseUrl, key: key.value, headers }, input.protocol).pipe(
      provideHttp,
      Effect.map((models = []) => models),
      Effect.catchTag("ProviderProblem", (problem) =>
        input.anyway === true ? Effect.undefined : Effect.fail(unavailable(problem)),
      ),
    );
    // That took a while, in which somebody else may have changed it. What this one left as it was stays as they made it.
    yield* atomically(
      Effect.gen(function* () {
        const now = (yield* store.locked).find(isIt);
        if (now === undefined && (yield* harnesses.has(name))) {
          return yield* new Rejected({
            reason: { _tag: "NameTaken" },
            detail: `A provider called ${name} already exists`,
          });
        }
        if (before !== undefined && now === undefined) {
          return yield* new Rejected({ reason: { _tag: "Invalid" }, detail: `${name} was removed meanwhile` });
        }
        const headersNow = headersOver(input.headers, headersBefore, yield* keys.headersOf(now));
        const saved = {
          name,
          baseUrl: unlessLeft(baseUrl, before?.baseUrl, now?.baseUrl),
          protocol: unlessLeft(input.protocol, before?.protocol, now?.protocol),
          ...(yield* keys.settle(name, input.key, key, now ?? { credential: null, ownsKey: false })),
          headers: yield* keys.sealHeaders(name, headersNow),
          headerNames: Object.keys(headersNow),
          offersAll: unlessLeft(input.offersAll, before?.offersAll, now?.offersAll),
        };
        const wasAsked = saved.baseUrl === baseUrl && (key.isNew || saved.credential === key.ref);
        yield* store.save({ ...saved, models: (wasAsked ? listed : undefined) ?? now?.models ?? [] });
        return undefined;
      }),
    );
    return yield* Effect.orDie(get(name));
  }, orDieAway);

  const check = Effect.fn("Providers.check")(function* (name: Provider.ProviderName) {
    const { one, models } = yield* find(name);
    if (one.isBroken) {
      return { listed: null, problem: "its stored settings can't be read. Save it again", probes: [] };
    }
    return yield* Effect.gen(function* () {
      const how = yield* keys.asked(one);
      yield* keys.noteUse(one);
      const listed = yield* listModels(how, one.protocol);
      const hasOwnList = listed !== undefined && one.variable === null;
      if (hasOwnList) {
        yield* asked(store.setListed(one, listed));
      }
      // Of the provider as it was read with its key: by now somebody may have given it another address.
      const offered = offeredBy(hasOwnList ? { ...one, models: listed } : one, models);
      // One that makes images would make one, which is paid for.
      const spoken = offered.flatMap((model) =>
        runsAgents(model) && Provider.isAgentProtocol(model.protocol) ? [{ ...model, protocol: model.protocol }] : [],
      );
      const cheapest = [...Map.groupBy(spoken, ({ protocol }) => protocol).values()].flatMap((all) =>
        all
          .toSorted((first, second) => (first.price?.output ?? Infinity) - (second.price?.output ?? Infinity))
          .slice(0, 1),
      );
      const probes = yield* Effect.forEach(
        cheapest,
        (model) =>
          Effect.map(probeModel(how, model), (problem) => ({ model: model.id, protocol: model.protocol, problem })),
        { concurrency: "unbounded" },
      );
      return { listed: listed?.length ?? null, problem: null, probes };
    }).pipe(
      provideHttp,
      Effect.catchTag("ProviderProblem", ({ detail }) => Effect.succeed({ listed: null, problem: detail, probes: [] })),
    );
  }, orDieAway);

  /** Of a provider that is there. */
  const changing = (name: Provider.ProviderName, change: Effect.Effect<void, DatabaseAway>) =>
    find(name).pipe(Effect.andThen(change), Effect.andThen(get(name)), orDieAway);

  const list = orDieAway(Effect.map(known, ({ providers, models }) => providers.map((one) => described(one, models))));
  const presetsInProviders = Effect.sync(presets);

  const offered = orDieAway(
    Effect.map(known, ({ providers, models }) =>
      providers.flatMap((one) => (one.isBroken ? [] : [{ provider: one.name, models: offeredBy(one, models) }])),
    ),
  );

  const openedInProviders = Effect.gen(function* () {
    const { providers, models } = yield* known;
    const usable = providers.filter(({ isBroken }) => !isBroken);
    const opened = yield* Effect.forEach(usable, (one) =>
      keys.asked(one).pipe(
        Effect.map(({ key, headers }) => [{ name: one.name, key, headers, models: offeredBy(one, models) }]),
        Effect.catchTag("ProviderProblem", (error) =>
          Effect.as(Effect.logWarning("A provider cannot be used", { provider: one.name, error }), []),
        ),
      ),
    );
    return opened.flat();
  }).pipe(orDieAway);

  const saveModels: Providers["Service"]["saveModels"] = Effect.fn("Providers.saveModels")((name, models) =>
    changing(name, atomically(store.sayOfModels(name, models))),
  );

  const addModel: Providers["Service"]["addModel"] = Effect.fn("Providers.addModel")((name, id) =>
    changing(name, asked(store.typeModel(name, id.trim()))),
  );

  const removeModel: Providers["Service"]["removeModel"] = Effect.fn("Providers.removeModel")((name, id) =>
    changing(name, asked(store.forgetTyped(name, id))),
  );

  const marks = Effect.gen(function* () {
    const [own, zones, limits] = yield* Effect.all([asked(store.marks), asked(store.zones), asked(store.turnLimits)], {
      concurrency: 3,
    });
    return (yield* known).providers.map(({ name, baseUrl }) => {
      return {
        name,
        usual: usualMarkOf(baseUrl),
        own: own.get(name) ?? null,
        zones: zones.get(name) ?? ALL_ZONES,
        turnLimits: limits.get(name) ?? NO_TURN_LIMITS,
      };
    });
  }).pipe(orDieAway);

  const setMark: Providers["Service"]["setMark"] = Effect.fn("Providers.setMark")(function* (name, mark) {
    yield* mustBeThere(name);
    yield* asked(store.setMark(name, mark));
    return undefined;
  }, orDieAway);

  const zonesInProviders = orDieAway(asked(store.zones));

  const setZones = Effect.fn("Providers.setZones")(function* (name: string, zones: Zones) {
    yield* mustBeThere(name);
    yield* asked(store.setZones(name, zones));
  }, orDieAway);

  const setTurnLimits = Effect.fn("Providers.setTurnLimits")(function* (name: string, limits: TurnLimits) {
    yield* mustBeThere(name);
    yield* asked(store.setTurnLimits(name, limits));
  }, orDieAway);

  const remove: Providers["Service"]["remove"] = Effect.fn("Providers.remove")(function* (name) {
    const isIt = (one: StoredProvider) => one.name === name;
    const providers = yield* atomically(
      // What was said of the models of a variable's provider stays.
      Effect.tap(store.locked, (all) =>
        all.some(isIt) ? Effect.andThen(store.remove(name), keys.forgetUses(name)) : Effect.void,
      ),
    );
    const removed = providers.find(isIt);
    return removed?.ownsKey === true ? removed.credential : null;
  }, orDieAway);

  const used = Effect.fn("Providers.used")(function* (model: ModelId, threadId: ThreadId) {
    const name = partsOf(model).provider;
    const one = withVariables(yield* asked(store.listProviders)).find((provider) => provider.name === name);
    if (one !== undefined) {
      yield* keys.noteUse(one, threadId);
    }
  }, orDieAway);

  const variables = keys.variables.map(({ variable, key }) => ({ variable, key }));

  // No service is at that address, so what is found is said of the maker's.
  const knownOf = Effect.fnUntraced(function* (name: string) {
    return yield* Effect.sync(() => findKnown("", name));
  });

  const know = Effect.fn("Providers.know")(function* (catalog: ModelCatalog) {
    const changed = Effect.andThen(Effect.sync(catalogs.lookAgain), Effect.andThen(tell("providers"), tell("models")));
    yield* Effect.acquireRelease(
      Effect.andThen(
        Effect.sync(() => catalogs.add(catalog)),
        changed,
      ),
      () =>
        Effect.andThen(
          Effect.sync(() => catalogs.remove(catalog)),
          changed,
        ),
    ).pipe(Effect.andThen(Effect.forkScoped(Stream.runForEach(catalog.changes, () => changed))), Effect.asVoid);
  });

  return Providers.of({
    list,
    presets: presetsInProviders,
    offered,
    opened: openedInProviders,
    save,
    check,
    saveModels,
    addModel,
    removeModel,
    marks,
    setMark,
    zones: zonesInProviders,
    setZones,
    setTurnLimits,
    remove,
    used,
    variables,
    knownOf,
    know,
  });
});

export const ProvidersLive = Layer.effect(Providers, makeProviders()).pipe(
  Layer.provide(Layer.merge(ProviderStoreLive, HarnessStoreLive)),
  Layer.provide(NoRedirects),
  Layer.orDie,
);
