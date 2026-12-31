// @module-tag database
import { rows } from "@loft/database/Store";
import { inserted, query } from "@loft/database/statements";
import { now } from "@loft/database/time";
import { ThreadId } from "@loft/domain/Thread";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { ThreadServerStore } from "../src/mcp/ThreadServerStore.ts";
import { ThreadServerStoreLive } from "../src/mcp/ThreadServerStoreLive.ts";
import { connectedIn, ServersGround, threadServerStoreContract } from "./support/contracts/threadServerStore.ts";
import { MigratedDatabase } from "./support/loft/migratedDatabase.ts";

const asThreads = rows(Schema.Struct({ id: ThreadId }));
const Ground = Layer.effect(
  ServersGround,
  Effect.map(SqlClient.SqlClient, (sql) => ({
    thread: Effect.flatMap(now, (time) =>
      sql`
        WITH project AS (INSERT INTO projects (zone_id, created_at, touched_at) SELECT id, ${time}, ${time} FROM zones WHERE is_usual RETURNING id)
        INSERT INTO threads (project_id, title, model, created_at, updated_at) SELECT id, 'Wells', 'demo/echo', ${time}, ${time} FROM project RETURNING id::text
      `.pipe(
        asThreads,
        inserted,
        Effect.map(({ id }) => id),
        query,
      ),
    ),
  })),
);
const Stores = Layer.provideMerge(Layer.merge(ThreadServerStoreLive, Ground), MigratedDatabase);

threadServerStoreContract(Stores);

layer(Stores)("the table of servers that agents have connected", (it) => {
  it.effect("loses them with their thread", () =>
    Effect.gen(function* () {
      const [store, ground, sql] = [yield* ThreadServerStore, yield* ServersGround, yield* SqlClient.SqlClient];
      const threadId = yield* ground.thread;
      yield* store.put(connectedIn(threadId, "tides"));
      yield* sql`DELETE FROM threads WHERE id = ${threadId}`;
      expect(yield* store.ofThread(threadId)).toEqual([]);
    }),
  );
});
