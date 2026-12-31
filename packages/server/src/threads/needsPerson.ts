import type * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

/** Whether a thread asks something, by a column with its ID: `isAwaited` of `Request.ts`, or what its agent goes on without. */
export const isAsking = (
  sql: SqlClient.SqlClient,
  threadId: Statement.Fragment,
  isAwaited: boolean,
): Statement.Fragment => sql`EXISTS (
  SELECT 1 FROM requests q WHERE q.thread_id = ${threadId} AND q.answer IS NULL
    AND (q.ask->>'_tag' <> 'Questions' OR (q.ask->>'isAwaited')::boolean) = ${isAwaited}::boolean
)`;

/** Whether it goes on only once a person has answered, or typed something into a command of it. */
export const needsPerson = (sql: SqlClient.SqlClient, threadId: Statement.Fragment): Statement.Fragment => sql`(
  ${isAsking(sql, threadId, true)}
  OR EXISTS (SELECT 1 FROM left_calls n WHERE n.thread_id = ${threadId} AND n.outcome IS NULL AND n.needs_person)
)`;
