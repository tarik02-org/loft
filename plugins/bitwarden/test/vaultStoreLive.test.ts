// @module-tag database
import { DatabaseTest } from "@loft/database/testing/DatabaseTest";
import { rows, uuid } from "@loft/database/Store";
import { inserted, query } from "@loft/database/statements";
import { ZoneId } from "@loft/domain/Zone";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { migrations } from "../src/server/migrations.ts";
import { VaultStoreLive } from "../src/server/VaultStoreLive.ts";
import { VaultGround, vaultStoreContract } from "./vaultStoreContract.ts";

const asZones = rows(Schema.Struct({ id: ZoneId }));

const Tables = Layer.effectDiscard(
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`CREATE TABLE zones (id uuid PRIMARY KEY DEFAULT gen_random_uuid())`;
    yield* sql`CREATE SCHEMA plugin_bitwarden`;
    yield* migrations["0001_Tables"];
  }),
);
const Ground = Layer.effect(
  VaultGround,
  Effect.map(SqlClient.SqlClient, (sql) => ({
    zone: sql`INSERT INTO zones DEFAULT VALUES RETURNING id::text`.pipe(
      asZones,
      inserted,
      query,
      Effect.map(({ id }) => id),
    ),
    end: (id) =>
      Effect.asVoid(
        query(sql`UPDATE plugin_bitwarden.vaults SET until = until - interval '8 hours' WHERE id = ${uuid(id)}`),
      ),
  })),
);

vaultStoreContract(Layer.provideMerge(Layer.merge(VaultStoreLive, Ground), Layer.provideMerge(Tables, DatabaseTest)));
