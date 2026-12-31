// @module-tag database
import { query } from "@loft/database/statements";
import { now } from "@loft/database/time";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import { PluginStore } from "../src/plugins/PluginStore.ts";
import { PluginStoreLive } from "../src/plugins/PluginStoreLive.ts";
import { fileOf, manifestOf, newId, PluginGround, pluginStoreContract } from "./support/contracts/pluginStore.ts";
import { MigratedDatabase } from "./support/loft/migratedDatabase.ts";

const Ground = Layer.effect(
  PluginGround,
  Effect.map(SqlClient.SqlClient, (sql) => ({
    pass: (hours) =>
      query(
        Effect.andThen(
          sql`UPDATE found_plugins SET found_at = found_at - make_interval(hours => ${hours})`,
          Effect.asVoid(sql`UPDATE plugin_sources SET looked_at = looked_at - make_interval(hours => ${hours})`),
        ),
      ),
  })),
);
const Stores = Layer.provideMerge(Layer.merge(PluginStoreLive, Ground), MigratedDatabase);

pluginStoreContract(Stores);

layer(Stores)("the tables of plugins", (it) => {
  it.effect("leave out a build that another version of Loft wrote in its own way", () =>
    Effect.gen(function* () {
      const store = yield* PluginStore;
      const sql = yield* SqlClient.SqlClient;
      const id = newId();
      yield* store.putBuild("known", manifestOf(id, "1.0.0"), fileOf("a"), null);
      yield* sql`
        INSERT INTO plugin_builds (hash, plugin_id, manifest, file, added_at) VALUES ('later', ${id}, '{"new": true}', ''::bytea, ${yield* now})
      `;
      const builds = yield* store.builds;
      yield* sql`DELETE FROM plugin_builds WHERE hash = 'later'`;
      expect(builds.map(({ hash }) => hash).filter((hash) => hash === "known" || hash === "later")).toEqual(["known"]);
    }),
  );
});
