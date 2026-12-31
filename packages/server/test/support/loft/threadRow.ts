import { rows } from "@loft/database/Store";
import { inserted, query } from "@loft/database/statements";
import { now } from "@loft/database/time";
import { ProjectId } from "@loft/domain/Project";
import { ThreadId } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";

const asIds = rows(Schema.Struct({ id: ThreadId }));
const asProjects = rows(Schema.Struct({ id: ProjectId }));

/** The row of a thread in a project of its own, for stores whose rows are about threads. */
export const threadRow = (sql: SqlClient.SqlClient) =>
  Effect.flatMap(now, (time) =>
    sql`
      WITH project AS (INSERT INTO projects (zone_id, created_at, touched_at) SELECT id, ${time}, ${time} FROM zones WHERE is_usual RETURNING id)
      INSERT INTO threads (project_id, title, model, created_at, updated_at) SELECT id, 'Tides', 'demo/echo', ${time}, ${time} FROM project RETURNING id::text
    `.pipe(
      asIds,
      inserted,
      Effect.map(({ id }) => id),
      query,
    ),
  );

/** The row of a project with nothing in it. */
export const projectRow = (sql: SqlClient.SqlClient) =>
  Effect.flatMap(now, (time) =>
    sql`INSERT INTO projects (zone_id, created_at, touched_at) SELECT id, ${time}, ${time} FROM zones WHERE is_usual RETURNING id::text`.pipe(
      asProjects,
      inserted,
      Effect.map(({ id }) => id),
      query,
    ),
  );
