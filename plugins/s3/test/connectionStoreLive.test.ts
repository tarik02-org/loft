// @module-tag database
import { rows } from "@loft/database/Store";
import { inserted, query } from "@loft/database/statements";
import { DatabaseTest } from "@loft/database/testing/DatabaseTest";
import { ZoneId } from "@loft/domain/Zone";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { ConnectionStoreLive } from "../src/server/ConnectionStoreLive.ts";
import { migrations } from "../src/server/migrations.ts";
import { ConnectionGround, connectionStoreContract } from "./connectionStoreContract.ts";

const asZones = rows(Schema.Struct({ id: ZoneId }));

/** The tables of the plugin, and what it takes of those of Loft. */
const Tables = Layer.effectDiscard(
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`CREATE TABLE zones (id uuid PRIMARY KEY DEFAULT gen_random_uuid())`;
    yield* sql`CREATE SCHEMA plugin_s3`;
    yield* Effect.all(Object.values(migrations), { discard: true });
  }),
);
const Ground = Layer.effect(
  ConnectionGround,
  Effect.map(SqlClient.SqlClient, (sql) => ({
    zone: sql`INSERT INTO zones DEFAULT VALUES RETURNING id::text`.pipe(
      asZones,
      inserted,
      query,
      Effect.map(({ id }) => id),
    ),
  })),
);

connectionStoreContract(
  Layer.merge(ConnectionStoreLive, Ground).pipe(Layer.provideMerge(Tables), Layer.provideMerge(DatabaseTest)),
);
