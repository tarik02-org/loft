import type * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

/**
 * Whether a project is there, by a column with its ID. One that was deleted keeps its rows while it can be restored, and
 * so do its threads: whatever finds these by itself leaves them out by this.
 */
export const isThere = (sql: SqlClient.SqlClient, projectId: Statement.Fragment): Statement.Fragment =>
  sql`${projectId} NOT IN (SELECT gone.id FROM projects gone WHERE gone.deleted_at IS NOT NULL)`;

/** The same of a thread, by a column with its ID. */
export const isThreadThere = (sql: SqlClient.SqlClient, threadId: Statement.Fragment): Statement.Fragment =>
  sql`${threadId} NOT IN (
    SELECT t.id FROM threads t JOIN projects gone ON gone.id = t.project_id WHERE gone.deleted_at IS NOT NULL
  )`;
