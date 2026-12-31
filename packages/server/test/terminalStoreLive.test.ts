// @module-tag database
import { rows } from "@loft/database/Store";
import { inserted, query } from "@loft/database/statements";
import { now } from "@loft/database/time";
import { EnvironmentId } from "@loft/domain/Environment";
import { ProjectId } from "@loft/domain/Project";
import { TerminalId } from "@loft/domain/Terminal";
import { ThreadId } from "@loft/domain/Thread";
import { expect, layer } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { TerminalStore } from "../src/terminals/TerminalStore.ts";
import { TerminalStoreLive } from "../src/terminals/TerminalStoreLive.ts";
import { TerminalGround, terminalStoreContract } from "./support/contracts/terminalStore.ts";
import { MigratedDatabase } from "./support/loft/migratedDatabase.ts";

const asEnvironments = rows(Schema.Struct({ id: EnvironmentId }));
const asThreads = rows(Schema.Struct({ id: ThreadId, projectId: ProjectId }));

const Ground = Layer.effect(
  TerminalGround,
  Effect.map(SqlClient.SqlClient, (sql) => ({
    environment: sql`
      INSERT INTO environments (name, target) VALUES (gen_random_uuid(), '{"_tag":"Local"}') RETURNING id::text
    `.pipe(
      asEnvironments,
      inserted,
      Effect.map(({ id }) => id),
      query,
    ),
    thread: (title) =>
      Effect.flatMap(now, (time) =>
        sql`
          WITH project AS (INSERT INTO projects (zone_id, created_at, touched_at) SELECT id, ${time}, ${time} FROM zones WHERE is_usual RETURNING id)
          INSERT INTO threads (project_id, title, model, created_at, updated_at) SELECT id, ${title}, 'demo/echo', ${time}, ${time} FROM project
          RETURNING id::text, project_id::text AS "projectId"
        `.pipe(asThreads, inserted, query),
      ),
    passes: (time) =>
      Effect.asVoid(
        query(sql`
          UPDATE terminal_followers SET until = until - ${Duration.toSeconds(time)}::float8 * interval '1 second'
        `),
      ),
  })),
);

const Terminals = Layer.merge(TerminalStoreLive, Ground).pipe(Layer.provideMerge(MigratedDatabase));

terminalStoreContract(Terminals);

layer(Terminals)("the table of terminals", (it) => {
  it.effect("says when each printed last, and of one that has printed nothing when it was started", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const store = yield* TerminalStore;
      const ground = yield* TerminalGround;
      const id = TerminalId.make(crypto.randomUUID());
      const environmentId = yield* ground.environment;
      const { projectId } = yield* ground.thread("Tides");
      const nothing = {
        threadId: null,
        callId: null,
        command: null,
        cwd: null,
        sealed: null,
        isLog: false,
        shell: null,
        readsInput: true,
      };
      yield* store.add({ ...nothing, id, environmentId, projectId, title: "shell" }, "a");
      yield* sql`UPDATE terminals SET started_at = to_timestamp(1000) WHERE id = ${id}`;
      expect(yield* store.printedAt(id)).toBe(1_000_000);
      yield* store.append(id, { bytes: new TextEncoder().encode("text"), offset: 0 }, 100, "a");
      expect(yield* store.printedAt(id)).toBe(yield* Clock.currentTimeMillis);
    }),
  );
});
