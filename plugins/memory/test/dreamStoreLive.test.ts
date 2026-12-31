// @module-tag database
import { rows } from "@loft/database/Store";
import { inserted, query } from "@loft/database/statements";
import { DatabaseTest } from "@loft/database/testing/DatabaseTest";
import { ProjectId } from "@loft/domain/Project";
import { ThreadId } from "@loft/domain/Thread";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { scopeKey } from "../src/Memory.ts";
import { DreamStore } from "../src/server/DreamStore.ts";
import { DreamStoreLive } from "../src/server/DreamStoreLive.ts";
import { migrations } from "../src/server/migrations.ts";
import { dreamAt, DreamGround, dreamStoreContract, somewhere } from "./dreamStoreContract.ts";

const asIds = rows(Schema.Struct({ id: Schema.String }));

/** The tables of the plugin, and what it takes of those of Loft. */
const Tables = Layer.effectDiscard(
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    for (const table of ["zones", "projects", "environments", "threads"]) {
      yield* sql`CREATE TABLE ${sql(table)} (id uuid PRIMARY KEY DEFAULT gen_random_uuid())`;
    }
    yield* sql`CREATE SCHEMA plugin_memory`;
    yield* migrations["0001_Tables"];
  }),
);
const Ground = Layer.effect(
  DreamGround,
  Effect.map(SqlClient.SqlClient, (sql) => {
    const newRow = (table: string) =>
      query(
        Effect.map(inserted(asIds(sql`INSERT INTO ${sql(table)} DEFAULT VALUES RETURNING id::text`)), ({ id }) => id),
      );
    return {
      thread: Effect.map(newRow("threads"), (id) => ThreadId.make(id)),
      project: Effect.map(newRow("projects"), (id) => ProjectId.make(id)),
    };
  }),
);
const Stores = Layer.merge(DreamStoreLive, Ground).pipe(Layer.provideMerge(Tables), Layer.provideMerge(DatabaseTest));

dreamStoreContract(Stores);

layer(Stores)("the tables of dreams", (it) => {
  it.effect("go on with the others where one cannot be read, and without a thread that is gone", () =>
    Effect.gen(function* () {
      const [store, ground, sql] = [yield* DreamStore, yield* DreamGround, yield* SqlClient.SqlClient];
      const [good, bad] = [somewhere(), somewhere()];
      const threadId = yield* ground.thread;
      yield* store.want([good, bad], null);
      yield* store.begin(scopeKey(good), { threadId, projectId: yield* ground.project });
      yield* sql`UPDATE plugin_memory.dreams SET scope = '{"_tag": "Moon"}' WHERE place = ${scopeKey(bad)}`;
      yield* sql`DELETE FROM threads WHERE id = ${threadId}`;
      expect(yield* dreamAt(good)).toMatchObject({ state: "Working", threadId: null, projectId: expect.any(String) });
      expect(yield* dreamAt(bad)).toBeUndefined();
    }),
  );
});
