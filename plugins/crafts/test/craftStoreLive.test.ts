// @module-tag database
import { expect, layer } from "@effect/vitest";
import { rows } from "@loft/database/Store";
import { inserted, query } from "@loft/database/statements";
import { DatabaseTest } from "@loft/database/testing/DatabaseTest";
import { ProjectId } from "@loft/domain/Project";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { CraftStore } from "../src/server/CraftStore.ts";
import { CraftStoreLive } from "../src/server/CraftStoreLive.ts";
import { migrations } from "../src/server/migrations.ts";
import { CraftGround, craftStoreContract } from "./craftStoreContract.ts";

const asProjects = rows(Schema.Struct({ id: ProjectId }));

/** The tables of the plugin, and what it takes of those of Loft. */
const Tables = Layer.effectDiscard(
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`CREATE TABLE projects (id uuid PRIMARY KEY DEFAULT gen_random_uuid())`;
    yield* sql`CREATE SCHEMA plugin_crafts`;
    yield* migrations["0001_Tables"];
  }),
);
const Ground = Layer.effect(
  CraftGround,
  Effect.map(SqlClient.SqlClient, (sql) => ({
    project: sql`INSERT INTO projects DEFAULT VALUES RETURNING id::text`.pipe(
      asProjects,
      inserted,
      Effect.map(({ id }) => id),
      query,
    ),
  })),
);
const Crafts = Layer.merge(CraftStoreLive, Ground).pipe(Layer.provideMerge(Tables), Layer.provideMerge(DatabaseTest));

craftStoreContract(Crafts);

layer(Crafts)("the tables of crafts", (it) => {
  it.effect("give two that are shown at the same moment a version each, and go with their project", () =>
    Effect.gen(function* () {
      const store = yield* CraftStore;
      const projectId = yield* (yield* CraftGround).project;
      const file = { place: null, path: "/workspace/a.html" };
      const keep = (page: string) => store.keep({ projectId, file, title: "Tides", page });
      const numbers = yield* Effect.all([keep("one"), keep("two")], { concurrency: 2 });
      expect(new Set(numbers)).toEqual(new Set([1, 2]));
      const sql = yield* SqlClient.SqlClient;
      yield* sql`DELETE FROM projects WHERE id = ${projectId}`;
      expect(yield* store.of(projectId)).toEqual([]);
      expect(yield* store.page(projectId, file)).toBeUndefined();
    }),
  );
});
