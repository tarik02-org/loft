// @module-tag database
import { rows } from "@loft/database/Store";
import { inserted, query } from "@loft/database/statements";
import { now } from "@loft/database/time";
import { EnvironmentId } from "@loft/domain/Environment";
import { ThreadId } from "@loft/domain/Thread";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import { ComputerStore } from "../src/environments/ComputerStore.ts";
import { ComputerStoreLive } from "../src/environments/ComputerStoreLive.ts";
import { TicketStoreLive } from "../src/environments/TicketStoreLive.ts";
import { ComputerGround, computerStoresContract } from "./support/contracts/computerStores.ts";
import { MigratedDatabase } from "./support/loft/migratedDatabase.ts";

const asEnvironments = rows(Schema.Struct({ id: EnvironmentId }));
const asThreads = rows(Schema.Struct({ id: ThreadId }));

const Ground = Layer.effect(
  ComputerGround,
  Effect.map(SqlClient.SqlClient, (sql) => ({
    environment: sql`
      INSERT INTO environments (name, target) VALUES (gen_random_uuid(), '{"_tag":"Computer"}') RETURNING id::text
    `.pipe(
      asEnvironments,
      inserted,
      Effect.map(({ id }) => id),
      query,
    ),
    remove: (id) => Effect.asVoid(query(sql`DELETE FROM environments WHERE id = ${id}`)),
    thread: Effect.flatMap(now, (time) =>
      sql`
        WITH project AS (INSERT INTO projects (zone_id, created_at, touched_at) SELECT id, ${time}, ${time} FROM zones WHERE is_usual RETURNING id)
        INSERT INTO threads (project_id, title, model, created_at, updated_at) SELECT id, 'Tides', 'demo/echo', ${time}, ${time} FROM project RETURNING id::text
      `.pipe(
        asThreads,
        inserted,
        Effect.map(({ id }) => id),
        query,
      ),
    ),
    close: (id) =>
      Effect.flatMap(now, (time) => Effect.asVoid(query(sql`UPDATE threads SET closed_at = ${time} WHERE id = ${id}`))),
    drop: (id) => Effect.asVoid(query(sql`DELETE FROM threads WHERE id = ${id}`)),
  })),
);
const Stores = Layer.mergeAll(ComputerStoreLive, TicketStoreLive, Ground).pipe(Layer.provideMerge(MigratedDatabase));

computerStoresContract(Stores);

layer(Stores)("the table of computers", (it) => {
  it.effect("says when each was there the last time, and passes over one that cannot be read", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { add, get, present, seen } = yield* ComputerStore;
      const { environment } = yield* ComputerGround;
      const [environmentId, broken] = [yield* environment, yield* environment];
      yield* add({ key: "kept", environmentId, system: "linux", arch: "x86_64" });
      yield* add({ key: "broken", environmentId: broken, system: "linux", arch: "x86_64" });
      const added = (yield* get(environmentId))?.seenAt ?? 0;
      yield* TestClock.adjust("1 minute");
      yield* seen("kept");
      expect((yield* get(environmentId))?.seenAt).toBe(added + 60_000);
      yield* sql`UPDATE computers SET rules = '{"network":"else"}' WHERE key = 'broken'`;
      const keys = new Set((yield* present).map(({ key }) => key));
      expect([keys.has("kept"), keys.has("broken")]).toEqual([true, false]);
    }),
  );
});
