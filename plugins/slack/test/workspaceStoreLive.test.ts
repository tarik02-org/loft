// @module-tag database
import { DatabaseTest } from "@loft/database/testing/DatabaseTest";
import { rows } from "@loft/database/Store";
import { inserted, query } from "@loft/database/statements";
import { ZoneId } from "@loft/domain/Zone";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { migrations } from "../src/server/migrations.ts";
import { WorkspaceStore } from "../src/server/WorkspaceStore.ts";
import { WorkspaceStoreLive } from "../src/server/WorkspaceStoreLive.ts";
import { WorkspaceGround, workspaceStoreContract } from "./workspaceStoreContract.ts";

const asZones = rows(Schema.Struct({ id: ZoneId }));

const Tables = Layer.effectDiscard(
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`CREATE TABLE zones (id uuid PRIMARY KEY DEFAULT gen_random_uuid())`;
    yield* sql`CREATE SCHEMA plugin_slack`;
    yield* migrations["0001_Tables"];
  }),
);
const Store = Layer.provide(WorkspaceStoreLive, NodeCrypto.layer);
const Ground = Layer.effect(
  WorkspaceGround,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    return {
      zone: sql`INSERT INTO zones DEFAULT VALUES RETURNING id::text`.pipe(
        asZones,
        inserted,
        query,
        Effect.map(({ id }) => id),
      ),
      another: Layer.build(Layer.fresh(Store)).pipe(
        Effect.map((context) => Context.get(context, WorkspaceStore)),
        Effect.provideService(SqlClient.SqlClient, sql),
      ),
    };
  }),
);

workspaceStoreContract(Layer.provideMerge(Layer.merge(Store, Ground), Layer.provideMerge(Tables, DatabaseTest)));
