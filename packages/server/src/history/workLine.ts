import { uuid } from "@loft/database/Store";
import type { ThreadId } from "@loft/domain/Thread";
import type * as SqlClient from "effect/sql/SqlClient";

/**
 * For a `WITH RECURSIVE`: `work` has a thread, and all that it was begun from, up to the one that a person began. A
 * subagent is of the thread that it works for, and a thread that an agent has started of the thread of that. `far` is how
 * many are between.
 */
export const workFrom = (sql: SqlClient.SqlClient, id: ThreadId) => sql`
  work AS (
    SELECT id, parent_id, started_by, project_id, 0 AS far FROM threads WHERE id = ${uuid(id)}
    UNION ALL
    SELECT t.id, t.parent_id, t.started_by, t.project_id, w.far + 1
    FROM threads t JOIN work w ON t.id = coalesce(w.parent_id, w.started_by)
  )
`;
