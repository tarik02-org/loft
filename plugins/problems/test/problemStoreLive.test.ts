// @module-tag database
import { expect, layer } from "@effect/vitest";
import { rows } from "@loft/database/Store";
import { inserted, query } from "@loft/database/statements";
import { DatabaseTest } from "@loft/database/testing/DatabaseTest";
import { ProjectId } from "@loft/domain/Project";
import { ThreadId } from "@loft/domain/Thread";
import { ZoneId } from "@loft/domain/Zone";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { ProblemId } from "../src/Problem.ts";
import { migrations } from "../src/server/migrations.ts";
import { ProblemStore } from "../src/server/ProblemStore.ts";
import { ProblemStoreLive } from "../src/server/ProblemStoreLive.ts";
import { commentBy, ProblemGround, problemStoreContract, reportBy } from "./problemStoreContract.ts";

const asZones = rows(Schema.Struct({ id: ZoneId }));
const asProjects = rows(Schema.Struct({ id: ProjectId }));
const asThreads = rows(Schema.Struct({ id: ThreadId }));

/** The tables of the plugin, and what it takes of those of Loft. */
const Tables = Layer.effectDiscard(
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`CREATE TABLE zones (id uuid PRIMARY KEY DEFAULT gen_random_uuid())`;
    yield* sql`CREATE TABLE projects (id uuid PRIMARY KEY DEFAULT gen_random_uuid())`;
    yield* sql`CREATE TABLE threads (id uuid PRIMARY KEY DEFAULT gen_random_uuid())`;
    yield* sql`CREATE SCHEMA plugin_problems`;
    yield* Effect.forEach(Object.values(migrations), (migration) => migration, { discard: true });
  }),
);
const Ground = Layer.effect(
  ProblemGround,
  Effect.map(SqlClient.SqlClient, (sql) => ({
    zone: sql`INSERT INTO zones DEFAULT VALUES RETURNING id::text`.pipe(
      asZones,
      inserted,
      Effect.map(({ id }) => id),
      query,
    ),
    thread: () =>
      Effect.gen(function* () {
        const project = yield* sql`INSERT INTO projects DEFAULT VALUES RETURNING id::text`.pipe(asProjects, inserted);
        const thread = yield* sql`INSERT INTO threads DEFAULT VALUES RETURNING id::text`.pipe(asThreads, inserted);
        return { id: thread.id, projectId: project.id };
      }).pipe(query),
  })),
);
const Problems = Layer.merge(ProblemStoreLive, Ground).pipe(
  Layer.provideMerge(Tables),
  Layer.provideMerge(DatabaseTest),
);

problemStoreContract(Problems);

layer(Problems)("the tables of problems", (it) => {
  it.effect("keep what was reported when its thread and project are gone, and go with their zone", () =>
    Effect.gen(function* () {
      const [store, ground, sql] = [yield* ProblemStore, yield* ProblemGround, yield* SqlClient.SqlClient];
      const zoneId = yield* ground.zone;
      const thread = yield* ground.thread(zoneId);
      const id = ProblemId.make(crypto.randomUUID());
      yield* store.open({ id, zoneId, title: "One" });
      yield* store.add(id, reportBy(thread));
      const comment = commentBy(thread.id);
      yield* store.comment(id, comment);
      yield* sql`DELETE FROM threads WHERE id = ${thread.id}`;
      yield* sql`DELETE FROM projects WHERE id = ${thread.projectId}`;
      expect((yield* store.get(id))?.reports).toMatchObject([
        { threadId: null, projectId: null, wanted: "More memory" },
      ]);
      expect((yield* store.get(id))?.comments).toMatchObject([{ ...comment, threadId: null }]);
      yield* sql`DELETE FROM zones WHERE id = ${zoneId}`;
      expect(yield* store.get(id)).toBeUndefined();
    }),
  );
});
