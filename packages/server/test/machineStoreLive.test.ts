// @module-tag database
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { rows } from "@loft/database/Store";
import { inserted, query } from "@loft/database/statements";
import { now } from "@loft/database/time";
import { EnvironmentId } from "@loft/domain/Environment";
import { ProjectId } from "@loft/domain/Project";
import { ThreadId } from "@loft/domain/Thread";
import { expect, layer } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import * as SqlClient from "effect/sql/SqlClient";

import { StorageStoreLive } from "../src/blobs/StorageStoreLive.ts";
import { MachineStore } from "../src/environments/MachineStore.ts";
import type { MachineChange, MachineRecord } from "../src/environments/MachineStore.ts";
import { MachineStoreLive } from "../src/environments/MachineStoreLive.ts";
import { atOnce } from "./support/atOnce.ts";
import { MachineGround, machineHere, machineStoreContract } from "./support/contracts/machineStore.ts";
import { MigratedDatabase } from "./support/loft/migratedDatabase.ts";

const asEnvironments = rows(Schema.Struct({ id: EnvironmentId }));
const asThreads = rows(Schema.Struct({ id: ThreadId, projectId: ProjectId }));

const Ground = Layer.effect(
  MachineGround,
  Effect.map(SqlClient.SqlClient, (sql) => ({
    environment: (name) =>
      sql`
        INSERT INTO environments (name, target) VALUES (${name}, '{"_tag":"Made","templateId":"t"}') RETURNING id::text
      `.pipe(
        asEnvironments,
        inserted,
        Effect.map(({ id }) => id),
        query,
      ),
    thread: Effect.flatMap(now, (time) =>
      sql`
        WITH project AS (INSERT INTO projects (zone_id, created_at, touched_at) SELECT id, ${time}, ${time} FROM zones WHERE is_usual RETURNING id)
        INSERT INTO threads (project_id, title, model, created_at, updated_at) SELECT id, 'Tides', 'demo/echo', ${time}, ${time} FROM project
        RETURNING id::text, project_id::text AS "projectId"
      `.pipe(asThreads, inserted, query),
    ),
    // A lease goes by the clock of the database, which `TestClock` does not move.
    passes: (time) =>
      TestClock.adjust(time).pipe(
        Effect.andThen(
          sql`UPDATE machines SET worker_until = worker_until - ${Duration.toSeconds(time)}::float8 * interval '1 second'`,
        ),
        query,
      ),
    now: Clock.currentTimeMillis,
  })),
);
// Without a server, which would do something with these machines.
const Stored = Layer.mergeAll(MachineStoreLive, StorageStoreLive, Ground).pipe(
  Layer.provideMerge(Layer.merge(MigratedDatabase, NodeCrypto.layer)),
);
machineStoreContract(Stored);

layer(Stored)("the table of machines", (it) => {
  it.effect("shows a rule what another one has written while it waited for that", () =>
    Effect.gen(function* () {
      const store = yield* MachineStore;
      /** What a rule is shown that comes while another change is not over yet, and what is left of both. */
      const second = Effect.fnUntraced(function* (first: MachineChange) {
        const id = yield* machineHere();
        const shown: Array<MachineRecord["wanted"]> = [];
        const [, changed] = yield* atOnce(
          store.change(id, () => first),
          store.change(id, (machine) => {
            shown.push(machine.wanted);
            return machine.wanted === "hot"
              ? { problem: "It saw what was before" }
              : { attempts: machine.attempts + 1 };
          }),
          // The database keeps only the beginning of a long statement.
          "m.environment_id",
        );
        return { shown, changed, left: yield* store.get(id) };
      });
      expect(yield* second({ wanted: "cold", attempts: 4 })).toMatchObject({
        shown: ["cold"],
        changed: { attempts: 5 },
        left: { wanted: "cold", attempts: 5, problem: null },
      });
      // Nothing becomes of one that is gone by then, and no rule is asked.
      expect(yield* second({ state: "deleted", wanted: "deleted" })).toMatchObject({
        shown: [],
        changed: undefined,
        left: { state: "deleted", problem: null },
      });
    }),
  );

  it.effect("goes on with the others where the row of one is broken, and does not take that one for gone", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const store = yield* MachineStore;
      const [good, bad] = [yield* machineHere(), yield* machineHere()];
      yield* sql`UPDATE machines SET spec = '{}' WHERE environment_id = ${bad}`;
      const alive = new Set((yield* store.alive).map(({ id }) => id));
      expect([alive.has(good), alive.has(bad)]).toEqual([true, false]);
      expect(yield* Effect.flip(store.get(bad))).toMatchObject({ _tag: "RowBroken", table: "machines", id: bad });
      yield* sql`DELETE FROM machines WHERE environment_id = ${bad}`;
      expect(yield* store.get(bad)).toBeUndefined();
    }),
  );
});
