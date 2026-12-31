// @module-tag database
import { rows } from "@loft/database/Store";
import { inserted, query } from "@loft/database/statements";
import { now } from "@loft/database/time";
import { EnvironmentId } from "@loft/domain/Environment";
import { ProjectId } from "@loft/domain/Project";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { AnsweredServerStoreLive } from "../src/mcp/AnsweredServerStoreLive.ts";
import { AnsweredGround, answeredServerStoreContract } from "./support/contracts/answeredServerStore.ts";
import { MigratedDatabase } from "./support/loft/migratedDatabase.ts";

const asProjects = rows(Schema.Struct({ id: ProjectId }));
const asEnvironments = rows(Schema.Struct({ id: EnvironmentId }));
const Ground = Layer.effect(
  AnsweredGround,
  Effect.map(SqlClient.SqlClient, (sql) => ({
    project: Effect.flatMap(now, (time) =>
      sql`INSERT INTO projects (zone_id, created_at, touched_at) SELECT id, ${time}, ${time} FROM zones WHERE is_usual RETURNING id::text`.pipe(
        asProjects,
        inserted,
        Effect.map(({ id }) => id),
        query,
      ),
    ),
    environment: sql`
      INSERT INTO environments (name, target) VALUES (gen_random_uuid()::text, '{"_tag": "Local"}') RETURNING id::text
    `.pipe(
      asEnvironments,
      inserted,
      Effect.map(({ id }) => id),
      query,
    ),
  })),
);

answeredServerStoreContract(Layer.provideMerge(Layer.merge(AnsweredServerStoreLive, Ground), MigratedDatabase));
