// @module-tag database
import { rows } from "@loft/database/Store";
import { inserted, query } from "@loft/database/statements";
import { EnvironmentId } from "@loft/domain/Environment";
import { TurnedOff } from "@loft/domain/TurnedOff";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { HarnessStore } from "../src/providers/HarnessStore.ts";
import { HarnessStoreLive } from "../src/providers/HarnessStoreLive.ts";
import { ProviderStore } from "../src/providers/ProviderStore.ts";
import { ProviderStoreLive } from "../src/providers/ProviderStoreLive.ts";
import { HarnessGround, harnessStoreContract, READY, savedHarness } from "./support/contracts/harnessStore.ts";
import { keptOf, providerStoreContract, saved } from "./support/contracts/providerStore.ts";
import { MigratedDatabase } from "./support/loft/migratedDatabase.ts";

const asIds = rows(Schema.Struct({ id: EnvironmentId }));
const asRows = rows(TurnedOff);

const Ground = Layer.effect(
  HarnessGround,
  Effect.map(SqlClient.SqlClient, (sql) => ({
    environment: sql`
      INSERT INTO environments (name, target) VALUES (gen_random_uuid()::text, '{"_tag":"Local"}') RETURNING id::text
    `.pipe(
      asIds,
      inserted,
      Effect.map(({ id }) => id),
      query,
    ),
  })),
);
const Stores = Layer.provideMerge(Layer.mergeAll(ProviderStoreLive, HarnessStoreLive, Ground), MigratedDatabase);

providerStoreContract(Stores);
harnessStoreContract(Stores);

layer(Stores)("the tables of providers", (it) => {
  it.effect("lists what cannot be read with what can, and nothing in place of the rest", () =>
    Effect.gen(function* () {
      const store = yield* ProviderStore;
      const sql = yield* SqlClient.SqlClient;
      const { name } = yield* saved({ protocol: "google", headerNames: ["x-team"], models: ["m", "n"] });
      yield* store.sayOfModels(name, [
        { id: "m", own: { isOffered: false } },
        { id: "n", own: { name: "Mine" } },
      ]);
      yield* store.setMark(name, { _tag: "Drawing", name: "Groq" });
      yield* sql`UPDATE providers SET protocol = 'telepathy' WHERE name = ${name}`;
      yield* sql`UPDATE provider_models SET own = '{"window":"wide"}' WHERE provider = ${name} AND model = 'm'`;
      yield* sql`UPDATE provider_marks SET mark = '{"_tag":"Letters"}' WHERE provider = ${name}`;
      yield* sql`
        INSERT INTO providers (name, base_url, models, credential) VALUES ('Not A Name', 'x', '{o,null}', 'nowhere')
      `;
      const { provider, models, mark } = yield* keptOf(name);
      const odd = (yield* store.listProviders).find((one) => String(one.name) === "Not A Name");
      const all = yield* Effect.exit(store.all);
      // Saving it anew mends it.
      yield* store.save({ ...(yield* Effect.fromNullishOr(provider)), protocol: "google" });
      const mended = (yield* keptOf(name)).provider;
      yield* sql`DELETE FROM providers WHERE name IN (${name}, 'Not A Name')`;
      expect(provider).toMatchObject({ protocol: null, headerNames: ["x-team"], models: ["m", "n"], isBroken: true });
      expect(odd).toMatchObject({ name: "Not A Name", credential: null, models: ["o"], isBroken: true });
      expect(models.map(({ model, own, isBroken }) => [model, own, isBroken])).toEqual([
        ["m", {}, true],
        ["n", { name: "Mine" }, false],
      ]);
      expect(mark).toBeUndefined();
      expect(all._tag).toBe("Failure");
      expect(mended).toMatchObject({ protocol: "google", isBroken: false });
    }),
  );

  it.effect("lets nobody else change a provider while one has them locked", () =>
    Effect.gen(function* () {
      const store = yield* ProviderStore;
      const sql = yield* SqlClient.SqlClient;
      const provider = yield* saved();
      const adding = (id: string) =>
        sql.withTransaction(
          Effect.gen(function* () {
            const now = (yield* store.locked).find(({ name }) => name === provider.name);
            yield* store.save({ ...provider, models: [...(now?.models ?? []), id] });
          }),
        );
      yield* Effect.forEach(["a", "b", "c"], adding, { concurrency: "unbounded" });
      expect((yield* keptOf(provider.name)).provider?.models.toSorted()).toEqual(["a", "b", "c"]);
    }),
  );

  it.effect("forgets of one that is removed that it was turned off, and of no other", () =>
    Effect.gen(function* () {
      const [providers, harnesses] = [yield* ProviderStore, yield* HarnessStore];
      const sql = yield* SqlClient.SqlClient;
      const [service, other, program] = [yield* saved(), yield* saved(), yield* savedHarness()];
      const names = [service, other, program].map(({ name }) => name);
      yield* sql`INSERT INTO turned_off (page, row) SELECT 'apis', name FROM unnest(${names}::text[]) name`;
      yield* providers.remove(service.name);
      yield* harnesses.remove(program.name);
      const left = yield* asRows(sql`DELETE FROM turned_off WHERE row = ANY(${names}::text[]) RETURNING page, row`);
      expect(left).toEqual([{ page: "apis", row: other.name }]);
    }),
  );

  it.effect("keeps a program whose machine is gone, and leaves out one that cannot be read", () =>
    Effect.gen(function* () {
      const store = yield* HarnessStore;
      const sql = yield* SqlClient.SqlClient;
      const [left, broken] = [yield* savedHarness(), yield* savedHarness()];
      yield* store.say(left, { state: READY, models: [] });
      yield* sql`DELETE FROM environments WHERE id = ${left.environmentId}::uuid`;
      yield* sql`UPDATE harnesses SET state = '{"_tag":"Dreaming"}' WHERE name = ${broken.name}`;
      const all = (yield* store.list).filter(({ name }) => [left.name, broken.name].includes(name));
      yield* sql`DELETE FROM harnesses WHERE name = ${broken.name}`;
      expect(all).toEqual([{ ...left, chosen: null, environmentId: null, state: READY, models: [] }]);
    }),
  );
});
