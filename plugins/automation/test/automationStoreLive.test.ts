// @module-tag database
import { rows } from "@loft/database/Store";
import { inserted, query } from "@loft/database/statements";
import { DatabaseTest } from "@loft/database/testing/DatabaseTest";
import { ProjectId } from "@loft/domain/Project";
import { ThreadId } from "@loft/domain/Thread";
import { expect, layer } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { AutomationStore } from "../src/server/AutomationStore.ts";
import { AutomationStoreLive } from "../src/server/AutomationStoreLive.ts";
import { migrations } from "../src/server/migrations.ts";
import { AutomationGround, added, automationStoreContract } from "./automationStoreContract.ts";

const asThreads = rows(Schema.Struct({ id: ThreadId, projectId: ProjectId }));

/** The tables of the plugin, and what it takes of those of Loft. */
const Tables = Layer.effectDiscard(
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`CREATE TABLE projects (id uuid PRIMARY KEY DEFAULT gen_random_uuid())`;
    yield* sql`
      CREATE TABLE threads (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(), project_id uuid NOT NULL REFERENCES projects ON DELETE CASCADE
      )
    `;
    yield* sql`CREATE SCHEMA plugin_automation`;
    yield* migrations["0001_Tables"];
    yield* migrations["0002_Missed"];
  }),
);

/** All times in the tables, as nothing moves the clock of the database. */
const TIMES = { automations: ["next_at", "refused_at", "created_at", "changed_at"], automation_runs: ["created_at"] };
const Ground = Layer.effect(
  AutomationGround,
  Effect.map(SqlClient.SqlClient, (sql) => ({
    thread: sql`
      WITH project AS (INSERT INTO projects DEFAULT VALUES RETURNING id)
      INSERT INTO threads (project_id) SELECT id FROM project RETURNING id::text, project_id::text AS "projectId"
    `.pipe(asThreads, inserted, query),
    now: Clock.currentTimeMillis,
    passes: (time: Duration.Input) =>
      Effect.forEach(Object.entries(TIMES), ([table, columns]) =>
        Effect.forEach(
          columns,
          (column) =>
            sql`
              UPDATE ${sql(`plugin_automation.${table}`)}
              SET ${sql(column)} = ${sql(column)} - make_interval(secs => ${Duration.toSeconds(time)}::float8)
            `,
        ),
      ).pipe(query),
  })),
);
const Stored = Layer.merge(AutomationStoreLive, Ground).pipe(
  Layer.provideMerge(Tables),
  Layer.provideMerge(DatabaseTest),
);

automationStoreContract(Stored);

layer(Stored)("the tables of automations", (it) => {
  it.effect("have nobody wait for one that another one is at", () =>
    Effect.gen(function* () {
      const store = yield* AutomationStore;
      const sql = yield* SqlClient.SqlClient;
      const { id } = yield* added();
      const [isTaken, isOver] = [yield* Deferred.make<boolean>(), yield* Deferred.make<void>()];
      const first = yield* Effect.forkChild(
        sql.withTransaction(
          Effect.andThen(
            Effect.flatMap(store.lockFree(id), (is) => Deferred.succeed(isTaken, is)),
            Deferred.await(isOver),
          ),
        ),
        { startImmediately: true },
      );
      const seen = { first: yield* Deferred.await(isTaken), second: yield* store.lockFree(id) };
      yield* Deferred.succeed(isOver, undefined);
      yield* Fiber.join(first);
      expect(seen).toEqual({ first: true, second: false });
    }),
  );

  it.effect("lose one with its thread or its project, and what it knew with it", () =>
    Effect.gen(function* () {
      const store = yield* AutomationStore;
      const sql = yield* SqlClient.SqlClient;
      const [gone, stays, inProject] = [yield* added(), yield* added(), yield* added()];
      yield* store.beginLooking(gone.id, ["one"]);
      yield* sql`DELETE FROM threads WHERE id = ${gone.threadId}`;
      yield* sql`DELETE FROM projects WHERE id = ${inProject.projectId}`;
      expect(yield* store.get(inProject.id)).toBeUndefined();
      expect(yield* store.get(gone.id)).toBeUndefined();
      expect((yield* store.things(gone.id)).size).toBe(0);
      expect(yield* store.get(stays.id)).toMatchObject({ id: stays.id });
    }),
  );
});
