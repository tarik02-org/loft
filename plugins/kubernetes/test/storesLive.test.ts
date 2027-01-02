// @module-tag database
import { expect, layer } from "@effect/vitest";
import { rows } from "@loft/database/Store";
import { inserted, query } from "@loft/database/statements";
import { DatabaseTest } from "@loft/database/testing/DatabaseTest";
import { CredentialRef } from "@loft/domain/Credential";
import { ThreadId } from "@loft/domain/Thread";
import { ZoneId } from "@loft/domain/Zone";
import { onlyIn } from "@loft/domain/Zones";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { ClusterId } from "../src/Cluster.ts";
import { ClusterStore } from "../src/server/ClusterStore.ts";
import { ClusterStoreLive } from "../src/server/ClusterStoreLive.ts";
import { migrations } from "../src/server/migrations.ts";
import { WatchStore } from "../src/server/WatchStore.ts";
import { WatchStoreLive } from "../src/server/WatchStoreLive.ts";
import { WatchId } from "../src/Watch.ts";
import { Ground, storeContract } from "./storeContract.ts";

const asZones = rows(Schema.Struct({ id: ZoneId }));
const asThreads = rows(Schema.Struct({ id: ThreadId }));

/** The tables of the plugin, and what it takes of those of Loft. */
const Tables = Layer.effectDiscard(
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`CREATE TABLE zones (id uuid PRIMARY KEY DEFAULT gen_random_uuid())`;
    yield* sql`CREATE TABLE threads (id uuid PRIMARY KEY DEFAULT gen_random_uuid())`;
    yield* sql`CREATE SCHEMA plugin_kubernetes`;
    yield* Effect.all(Object.values(migrations), { discard: true });
  }),
);
const GroundLive = Layer.effect(
  Ground,
  Effect.map(SqlClient.SqlClient, (sql) => ({
    zone: sql`INSERT INTO zones DEFAULT VALUES RETURNING id::text`.pipe(
      asZones,
      inserted,
      query,
      Effect.map(({ id }) => id),
    ),
    thread: sql`INSERT INTO threads DEFAULT VALUES RETURNING id::text`.pipe(
      asThreads,
      inserted,
      query,
      Effect.map(({ id }) => id),
    ),
  })),
);
const Stores = Layer.mergeAll(ClusterStoreLive, WatchStoreLive, GroundLive).pipe(
  Layer.provideMerge(Tables),
  Layer.provideMerge(DatabaseTest),
);

storeContract(Stores);

layer(Stores)("watches in the database", (it) => {
  it.effect("go with their thread, and with their cluster", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { thread, zone } = yield* Ground;
      const clusters = yield* ClusterStore;
      const watches = yield* WatchStore;
      const clusterId = ClusterId.make(crypto.randomUUID());
      yield* clusters.put({
        id: clusterId,
        name: "pier",
        address: "https://pier.example",
        ca: null,
        serverName: null,
        way: null,
        credential: CredentialRef.make("loft/pier"),
        about: "",
        zones: onlyIn(yield* zone),
      });
      const [one, other] = [yield* thread, yield* thread];
      yield* Effect.forEach([one, other], (threadId) =>
        watches.put({
          id: WatchId.make(crypto.randomUUID()),
          threadId,
          clusterId,
          group: "",
          kind: "Node",
          namespace: null,
          name: "mars",
          on: "failed",
          note: "Look",
          told: "failed",
          since: 0,
        }),
      );
      yield* sql`DELETE FROM threads WHERE id = ${one}`;
      expect((yield* watches.list()).map(({ threadId }) => threadId)).toEqual([other]);
      yield* clusters.remove(clusterId);
      expect(yield* watches.list()).toEqual([]);
    }),
  );
});
