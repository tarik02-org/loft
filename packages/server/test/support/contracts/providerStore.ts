import { makeAtomically } from "@loft/database/Store";
import { CredentialRef } from "@loft/domain/Credential";
import type { ProviderMark } from "@loft/domain/Provider";
import { ProviderName } from "@loft/domain/Provider";
import { ALL_ZONES, NO_ZONE } from "@loft/domain/Zones";
import { NO_TURN_LIMITS } from "@loft/domain/TurnSlot";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";
import type * as SqlClient from "effect/sql/SqlClient";

import { ProviderStore } from "../../../src/providers/ProviderStore.ts";
import type { StoredProvider } from "../../../src/providers/ProviderStore.ts";

let names = 0;
export const newName = Effect.sync(() => ProviderName.make(`harbour-${(names += 1)}`));

const KEY = CredentialRef.make("loft/harbour-api-key");
export const providerOf = (name: ProviderName, more: Partial<StoredProvider> = {}): StoredProvider => ({
  name,
  baseUrl: "https://models.example/v1",
  protocol: null,
  credential: null,
  ownsKey: false,
  headers: null,
  headerNames: [],
  offersAll: true,
  models: [],
  ...more,
});
export const saved = Effect.fnUntraced(function* (more: Partial<StoredProvider> = {}) {
  const provider = providerOf(yield* newName, more);
  yield* (yield* ProviderStore).save(provider);
  return provider;
});

/** What is kept of one, whoever asks for it. */
export const keptOf = Effect.fnUntraced(function* (name: ProviderName) {
  const store = yield* ProviderStore;
  const isIt = (one: { readonly name: string }) => one.name === name;
  const atomically = yield* makeAtomically();
  const { providers, models } = yield* store.list;
  return {
    provider: providers.find(isIt),
    elsewhere: [(yield* store.listProviders).find(isIt), (yield* atomically(store.locked)).find(isIt)],
    models: models.filter(({ provider }) => provider === name),
    mark: (yield* store.marks).get(name),
  };
});
const LETTERS: ProviderMark = { _tag: "Letters", letters: "H", hue: 200 };

/** What a store of providers promises, wherever it keeps them. */
export const providerStoreContract = <E>(where: Layer.Layer<ProviderStore | SqlClient.SqlClient, E>) => {
  layer(where)("a store of providers", (it) => {
    it.effect("has the one that was saved last under a name, as it was saved", () =>
      Effect.gen(function* () {
        const store = yield* ProviderStore;
        const first = yield* saved({ protocol: "google", credential: KEY, ownsKey: true, models: ["b", "a"] });
        const { name } = first;
        const before = yield* keptOf(name);
        const next = providerOf(name, {
          baseUrl: "https://other.example",
          credential: KEY,
          headers: new Uint8Array([1, 2, 3]),
          headerNames: ["x-team"],
          offersAll: false,
          models: ["c"],
        });
        yield* store.save(next);
        const after = yield* keptOf(name);
        expect(before.provider).toEqual({ ...first, isBroken: false });
        expect(before.elsewhere).toEqual([before.provider, before.provider]);
        expect({ ...after.provider, headers: [...(after.provider?.headers ?? [])] }).toEqual({
          ...next,
          headers: [1, 2, 3],
          isBroken: false,
        });
        expect((yield* store.all).providers.filter((one) => one.name === name)).toHaveLength(1);
      }),
    );

    it.effect("has no key of its own where it has none", () =>
      Effect.gen(function* () {
        const { name } = yield* saved({ ownsKey: true });
        expect((yield* keptOf(name)).provider).toMatchObject({ credential: null, ownsKey: false });
      }),
    );

    it.effect("takes a list of models only from the address that it has", () =>
      Effect.gen(function* () {
        const store = yield* ProviderStore;
        const { name, baseUrl } = yield* saved({ models: ["old"] });
        yield* store.setListed({ name, baseUrl: "https://before.example" }, ["stray"]);
        const before = (yield* keptOf(name)).provider?.models;
        yield* store.setListed({ name, baseUrl }, ["new", "newer"]);
        expect([before, (yield* keptOf(name)).provider?.models]).toEqual([["old"], ["new", "newer"]]);
      }),
    );

    it.effect("forgets a model of which nothing is said any more, unless somebody typed it in", () =>
      Effect.gen(function* () {
        const store = yield* ProviderStore;
        const { name } = yield* saved();
        yield* store.typeModel(name, "typed");
        yield* store.sayOfModels(name, [
          { id: "said", own: { isOffered: false, price: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0 } } },
          { id: "typed", own: { name: "Mine" } },
        ]);
        const said = (yield* keptOf(name)).models;
        yield* store.sayOfModels(name, [
          { id: "said", own: {} },
          { id: "typed", own: {} },
        ]);
        const { models } = yield* keptOf(name);
        expect(said).toEqual([
          {
            provider: name,
            model: "said",
            own: { isOffered: false, price: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0 } },
            isTyped: false,
            isBroken: false,
          },
          { provider: name, model: "typed", own: { name: "Mine" }, isTyped: true, isBroken: false },
        ]);
        expect(models).toEqual([{ provider: name, model: "typed", own: {}, isTyped: true, isBroken: false }]);
      }),
    );

    it.effect("takes away only what was typed in, with all that was said of it", () =>
      Effect.gen(function* () {
        const store = yield* ProviderStore;
        const { name } = yield* saved();
        const other = yield* saved();
        yield* store.sayOfModels(name, [{ id: "listed", own: { name: "Mine" } }]);
        yield* store.typeModel(name, "typed");
        yield* store.sayOfModels(name, [{ id: "typed", own: { name: "Mine too" } }]);
        yield* store.typeModel(other.name, "typed");
        yield* Effect.forEach(["listed", "typed"], (id) => store.forgetTyped(name, id));
        const left = [yield* keptOf(name), yield* keptOf(other.name)];
        expect(left.map(({ models }) => models.map(({ model }) => model))).toEqual([["listed"], ["typed"]]);
      }),
    );

    it.effect("keeps how one looks, also of one that is not stored, until somebody takes that back", () =>
      Effect.gen(function* () {
        const store = yield* ProviderStore;
        const name = yield* newName;
        yield* store.setMark(name, { _tag: "Drawing", name: "Groq" });
        yield* store.setMark(name, LETTERS);
        const { mark } = yield* keptOf(name);
        const inAll = (yield* store.all).marks.find(({ id }) => id === name);
        yield* store.setMark(name, null);
        expect([mark, inAll?.mark, (yield* keptOf(name)).mark]).toEqual([LETTERS, LETTERS, undefined]);
      }),
    );

    it.effect("keeps for which zones one is, also of one that is not stored, and nothing where nobody said it", () =>
      Effect.gen(function* () {
        const store = yield* ProviderStore;
        const [name, silent] = [yield* newName, yield* saved()];
        const said = Effect.map(store.zones, (all) => [all.get(name), all.get(silent.name)]);
        yield* store.setZones(name, NO_ZONE);
        const before = yield* said;
        yield* store.setZones(name, ALL_ZONES);
        expect(before).toEqual([NO_ZONE, undefined]);
        expect(yield* said).toEqual([ALL_ZONES, undefined]);
        yield* store.remove(name);
        expect(yield* said).toEqual([undefined, undefined]);
      }),
    );

    it.effect("keeps how many turns may be at work with one, until somebody takes that back or it is removed", () =>
      Effect.gen(function* () {
        const store = yield* ProviderStore;
        const name = yield* newName;
        const said = Effect.map(store.turnLimits, (all) => all.get(name));
        yield* store.setTurnLimits(name, { all: 3, models: {} });
        yield* store.setTurnLimits(name, { all: 2, models: { opus: 1 } });
        const before = yield* said;
        yield* store.setTurnLimits(name, NO_TURN_LIMITS);
        const without = yield* said;
        yield* store.setTurnLimits(name, { all: 1, models: {} });
        yield* store.remove(name);
        expect([before, without, yield* said]).toEqual([{ all: 2, models: { opus: 1 } }, undefined, undefined]);
      }),
    );

    it.effect("removes one with what was said of its models and how it looks, and nothing of another", () =>
      Effect.gen(function* () {
        const store = yield* ProviderStore;
        const [one, other] = [yield* saved(), yield* saved()];
        yield* Effect.forEach([one, other], ({ name }) =>
          Effect.andThen(store.sayOfModels(name, [{ id: "m", own: { name: "Mine" } }]), store.setMark(name, LETTERS)),
        );
        yield* store.remove(one.name);
        const [gone, left] = [yield* keptOf(one.name), yield* keptOf(other.name)];
        expect(gone).toEqual({ provider: undefined, elsewhere: [undefined, undefined], models: [], mark: undefined });
        expect(left).toMatchObject({ provider: { name: other.name }, models: [{ model: "m" }], mark: LETTERS });
      }),
    );
  });
};
