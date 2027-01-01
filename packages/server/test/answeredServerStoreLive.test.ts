// @module-tag database
import { rows } from "@loft/database/Store";
import { inserted, query } from "@loft/database/statements";
import { now } from "@loft/database/time";
import { EnvironmentId } from "@loft/domain/Environment";
import { McpServerName } from "@loft/domain/McpServer";
import { ProjectId } from "@loft/domain/Project";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { makeAnsweredQueries } from "../src/mcp/FoundServersLive.ts";
import { MigratedDatabase } from "./support/loft/migratedDatabase.ts";

const asProjects = rows(Schema.Struct({ id: ProjectId }));
const asEnvironments = rows(Schema.Struct({ id: EnvironmentId }));

const makeProject = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const time = yield* now;
  const { id } = yield* sql`
    INSERT INTO projects (zone_id, created_at, touched_at) SELECT id, ${time}, ${time} FROM zones WHERE is_usual RETURNING id::text
  `.pipe(asProjects, inserted, query);
  return id;
});

const makeEnvironment = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const { id } = yield* sql`
    INSERT INTO environments (name, target) VALUES (gen_random_uuid()::text, '{"_tag": "Local"}') RETURNING id::text
  `.pipe(asEnvironments, inserted, query);
  return id;
});

layer(MigratedDatabase)("the table of what was said of servers in files", (it) => {
  it.effect("has what was said last of each, by its project, its file and its name there", () =>
    Effect.gen(function* () {
      const store = yield* makeAnsweredQueries();
      const [projectId, other] = [yield* makeProject, yield* makeProject];
      const environmentId = yield* makeEnvironment;
      const one = { projectId, environmentId, file: "/srv/.mcp.json", entry: "db", digest: "a", server: null };
      const agreed = { ...one, digest: "b", server: McpServerName.make("db") };
      const elsewhere = { ...one, file: "/srv/.cursor/mcp.json" };
      yield* store.put(one);
      yield* store.put(elsewhere);
      yield* store.put({ ...one, projectId: other });
      yield* store.put(agreed);
      expect(yield* store.ofProject(projectId)).toEqual([elsewhere, agreed]);
      expect(yield* store.ofProject(other)).toEqual([{ ...one, projectId: other }]);
    }),
  );
});
