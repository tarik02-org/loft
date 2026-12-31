// @module-tag database
import { asked, rows } from "@loft/database/Store";
import { inserted, query } from "@loft/database/statements";
import { DatabaseTest } from "@loft/database/testing/DatabaseTest";
import { EnvironmentId } from "@loft/domain/Environment";
import { ProjectId } from "@loft/domain/Project";
import { ThreadId } from "@loft/domain/Thread";
import { ZoneId } from "@loft/domain/Zone";
import { expect, layer } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { MemoryStore } from "../src/server/MemoryStore.ts";
import { MemoryStoreLive } from "../src/server/MemoryStoreLive.ts";
import { migrations } from "../src/server/migrations.ts";
import { quietly } from "../src/server/discreetly.ts";
import { GLOBAL, made, MemoryGround, memoryStoreContract, write } from "./memoryStoreContract.ts";

const asIds = rows(Schema.Struct({ id: Schema.String }));

/** The tables of the plugin, and what it takes of those of Loft. */
const Tables = Layer.effectDiscard(
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    for (const table of ["zones", "projects", "environments", "threads"]) {
      yield* sql`CREATE TABLE ${sql(table)} (id uuid PRIMARY KEY DEFAULT gen_random_uuid())`;
    }
    yield* sql`CREATE SCHEMA plugin_memory`;
    yield* migrations["0001_Tables"];
  }),
);
const Ground = Layer.effect(
  MemoryGround,
  Effect.map(SqlClient.SqlClient, (sql) => {
    const newRow = <Id>(table: string, make: (id: string) => Id) =>
      sql`INSERT INTO ${sql(table)} DEFAULT VALUES RETURNING id::text`.pipe(
        asIds,
        inserted,
        Effect.map(({ id }) => make(id)),
        query,
      );
    return {
      zone: newRow("zones", (id) => ZoneId.make(id)),
      project: newRow("projects", (id) => ProjectId.make(id)),
      environment: newRow("environments", (id) => EnvironmentId.make(id)),
      thread: newRow("threads", (id) => ThreadId.make(id)),
      pass: (days: number) =>
        query(
          Effect.andThen(
            sql`
              UPDATE plugin_memory.memories SET created_at = created_at - make_interval(days => ${days}),
                changed_at = changed_at - make_interval(days => ${days}),
                last_read_at = last_read_at - make_interval(days => ${days})
            `,
            Effect.asVoid(sql`
              UPDATE plugin_memory.memory_batches SET created_at = created_at - make_interval(days => ${days})
            `),
          ),
        ),
    };
  }),
);
const Memories = Layer.merge(MemoryStoreLive, Ground).pipe(
  Layer.provideMerge(Tables),
  Layer.provideMerge(DatabaseTest),
);

memoryStoreContract(Memories);

/** All texts in a value, however deep, as a log may print them. */
const textsIn = (value: unknown, seenBefore = new Set<unknown>()): ReadonlyArray<string> => {
  if (typeof value !== "object" || value === null || seenBefore.has(value)) {
    return [String(value)];
  }
  seenBefore.add(value);
  return Reflect.ownKeys(value).flatMap((key) => textsIn(Reflect.get(value, key), seenBefore));
};

layer(Memories)("the tables of memories", (it) => {
  it.effect("take one that cannot be read neither for one that is gone nor for a name that is free", () =>
    Effect.gen(function* () {
      const store = yield* MemoryStore;
      const sql = yield* SqlClient.SqlClient;
      const [broken, well] = [made("tides", GLOBAL), made("winds", GLOBAL)];
      yield* write([broken, well]);
      const ids = [broken.memoryId, well.memoryId];
      yield* sql`UPDATE plugin_memory.memories SET origins = '[{"later": 1}]' WHERE id = ${broken.memoryId}`;
      const listed = yield* store.find({ ids });
      const read = yield* Effect.exit(store.read({ ids: [broken.memoryId] }));
      const called = yield* store.called(["tides"]);
      yield* sql`DELETE FROM plugin_memory.memories WHERE id = ANY(${ids}::text[]::uuid[])`;
      expect(listed.map(({ name }) => name)).toEqual(["winds"]);
      expect(Exit.isFailure(read) && Cause.hasDies(read.cause)).toBe(true);
      expect(called.map(({ id }) => id)).toEqual([broken.memoryId]);
    }),
  );

  it.effect("keep what memories say out of the log, also when the database fails on them", () =>
    Effect.gen(function* () {
      const logged: Array<string> = [];
      const Logged = Logger.layer([
        Logger.make(({ message, cause }) => {
          logged.push(...textsIn(message), ...textsIn(cause));
        }),
      ]);
      const sql = yield* SqlClient.SqlClient;
      yield* sql`
        CREATE FUNCTION quoting() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN RAISE EXCEPTION 'cannot take %', NEW.body; END $$
      `;
      yield* sql`CREATE TRIGGER quoting BEFORE INSERT ON plugin_memory.memories FOR EACH ROW EXECUTE FUNCTION quoting()`;
      const failed = yield* Effect.exit(quietly(asked(write([made("it", GLOBAL, { body: "A PRIVATE matter" })]))));
      yield* Effect.logError("As a tool that broke is logged", { defect: failed }).pipe(Effect.provide(Logged));
      yield* sql`DROP FUNCTION quoting() CASCADE`;
      const log = logged.join("\n");
      expect(log).toContain("MemoriesBroke");
      expect(log).not.toContain("PRIVATE");
    }),
  );

  it.effect("lose the memories of a project with it, and not those that one of its threads has made elsewhere", () =>
    Effect.gen(function* () {
      const [store, ground, sql] = [yield* MemoryStore, yield* MemoryGround, yield* SqlClient.SqlClient];
      const [projectId, threadId, zoneId] = [yield* ground.project, yield* ground.thread, yield* ground.zone];
      const [inside, wide] = [made("inside", { _tag: "Project", zoneId, projectId }), made(threadId, GLOBAL)];
      yield* write([inside, wide]);
      yield* sql`UPDATE plugin_memory.memories SET thread_id = ${threadId} WHERE id = ${wide.memoryId}`;
      yield* sql`DELETE FROM projects WHERE id = ${projectId}`;
      yield* sql`DELETE FROM threads WHERE id = ${threadId}`;
      expect(yield* store.read({ ids: [inside.memoryId, wide.memoryId] })).toMatchObject([
        { id: wide.memoryId, threadId: null },
      ]);
    }),
  );
});
