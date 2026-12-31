import { DatabaseTest } from "@loft/database/testing/DatabaseTest";
import { rows } from "@loft/database/Store";
import { inserted, query } from "@loft/database/statements";
import { ZoneId } from "@loft/domain/Zone";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { migrations } from "../src/server/migrations.ts";

const asZones = rows(Schema.Struct({ id: ZoneId }));

/** The tables of the plugin, with those of Loft that they stand beside. */
export const TelegramTables = Layer.effectDiscard(
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`CREATE TABLE zones (id uuid PRIMARY KEY DEFAULT gen_random_uuid())`;
    yield* sql`CREATE SCHEMA plugin_telegram`;
    yield* migrations["0001_Tables"];
  }),
).pipe(Layer.provideMerge(DatabaseTest));

export const newZone = Effect.flatMap(SqlClient.SqlClient, (sql) =>
  sql`INSERT INTO zones DEFAULT VALUES RETURNING id::text`.pipe(
    asZones,
    inserted,
    query,
    Effect.map(({ id }) => id),
  ),
);
