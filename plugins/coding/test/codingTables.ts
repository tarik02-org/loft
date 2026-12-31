import { DatabaseTest } from "@loft/database/testing/DatabaseTest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import { migrations } from "../src/server/migrations.ts";

/** The tables of the plugin in a database of their own, and what it takes of those of Loft. */
export const CodingTables = Layer.effectDiscard(
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`CREATE TABLE projects (id uuid PRIMARY KEY)`;
    yield* sql`
      CREATE TABLE threads (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(), project_id uuid NOT NULL REFERENCES projects ON DELETE CASCADE
      )
    `;
    yield* sql`CREATE SCHEMA plugin_coding`;
    yield* Effect.all(Object.values(migrations), { discard: true });
  }),
).pipe(Layer.provideMerge(DatabaseTest));
