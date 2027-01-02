import * as Provider from "@loft/domain/Provider";
import type { TurnLimits } from "@loft/domain/TurnSlot";
import type { Zones } from "@loft/domain/Zones";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { ProviderStore } from "./ProviderStore.ts";
import type { ListedModel, ListedProvider } from "./ProviderStore.ts";

/**
 * What the tables have. They outlive a server, and a test may write into them what the store never does: a provider or a
 * model that cannot be read is one that `isBroken`.
 */
export interface ProviderRows {
  readonly providers: Map<string, ListedProvider>;
  /** By provider, and by model. */
  readonly models: Map<string, Map<string, ListedModel>>;
  readonly marks: Map<string, Provider.ProviderMark>;
  readonly zones: Map<string, Zones>;
  readonly limits: Map<string, TurnLimits>;
}
export const makeProviderRows = (): ProviderRows => ({
  providers: new Map(),
  models: new Map(),
  marks: new Map(),
  zones: new Map(),
  limits: new Map(),
});

const OwnJson = Schema.fromJsonString(Provider.OwnModel);
const MarkJson = Schema.fromJsonString(Provider.ProviderMark);
const [encodeOwn, decodeOwn] = [Schema.encodeSync(OwnJson), Schema.decodeSync(OwnJson)];
const [encodeMark, decodeMark] = [Schema.encodeSync(MarkJson), Schema.decodeSync(MarkJson)];

const byName =
  <Row>(nameOf: (row: Row) => string) =>
  (one: Row, other: Row): number =>
    nameOf(one) < nameOf(other) ? -1 : 1;

/**
 * `ProviderStore` in memory. Nobody is ever in the way of who has `locked` it, a transaction takes nothing back, and it
 * takes a zero in a text, which PostgreSQL refuses.
 */
export const providerStoreTest = ({ providers, models, marks, zones: places, limits }: ProviderRows) => {
  const listProviders = Effect.sync(() => [...providers.values()].toSorted(byName(({ name }) => name)));
  const listModels = Effect.sync(() =>
    [...models.values()].flatMap((all) => Array.from(all.values())).toSorted(byName(({ model }) => model)),
  );
  const modelsOf = (name: string) => {
    const all = models.get(name) ?? new Map<string, ListedModel>();
    models.set(name, all);
    return all;
  };
  const list = Effect.all({ providers: listProviders, models: listModels });

  return Layer.succeed(ProviderStore, {
    all: Effect.gen(function* () {
      const all = yield* list;
      if ([...all.providers, ...all.models].some(({ isBroken }) => isBroken)) {
        return yield* Effect.die(new Error("A row is not as it should be"));
      }
      return { ...all, marks: [...marks].map(([id, mark]) => ({ id, mark })) };
    }),
    list,
    listProviders,
    locked: listProviders,
    save: (provider) =>
      Effect.sync(() => {
        const { credential, ownsKey } = provider;
        providers.set(provider.name, { ...provider, ownsKey: ownsKey && credential !== null, isBroken: false });
      }),
    setListed: ({ name, baseUrl }, listed) =>
      Effect.sync(() => {
        const one = providers.get(name);
        if (one?.baseUrl === baseUrl) {
          providers.set(name, { ...one, models: listed });
        }
      }),
    remove: (name) =>
      Effect.sync(() => {
        providers.delete(name);
        models.delete(name);
        marks.delete(name);
        places.delete(name);
        limits.delete(name);
      }),
    sayOfModels: (name, said) =>
      Effect.sync(() => {
        const all = modelsOf(name);
        for (const { id, own } of said) {
          const isTyped = all.get(id)?.isTyped === true;
          const kept = decodeOwn(encodeOwn(own));
          all.set(id, { provider: name, model: id, own: kept, isTyped, isBroken: false });
        }
        for (const [id, { own, isTyped, isBroken }] of all) {
          if (!isTyped && !isBroken && Object.keys(own).length === 0) {
            all.delete(id);
          }
        }
      }),
    typeModel: (name, id) =>
      Effect.sync(() => {
        const all = modelsOf(name);
        const before = all.get(id) ?? { provider: name, model: id, own: {}, isBroken: false };
        all.set(id, { ...before, isTyped: true });
      }),
    marks: Effect.sync(() => new Map(marks)),
    zones: Effect.sync(() => new Map(places)),
    setZones: (name, zones) => Effect.sync(() => void places.set(name, zones)),
    turnLimits: Effect.sync(() => new Map(limits)),
    setTurnLimits: (name, next) =>
      Effect.sync(() => {
        if (next.all === undefined && Object.keys(next.models).length === 0) {
          limits.delete(name);
        } else {
          limits.set(name, next);
        }
      }),
    setMark: (name, mark) =>
      Effect.sync(() => {
        if (mark === null) {
          marks.delete(name);
        } else {
          marks.set(name, decodeMark(encodeMark(mark)));
        }
      }),
    forgetTyped: (name, id) =>
      Effect.sync(() => {
        const all = modelsOf(name);
        if (all.get(id)?.isTyped === true) {
          all.delete(id);
        }
      }),
  });
};
