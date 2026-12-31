import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * - `threads.reopened_at`: when a person last wrote in the thread or reopened it. What its work had come to before does not
 *   settle it. For threads there are, only the time of their project is known.
 * - `threads.is_kept_open`: whether it stays open until they write there. `closed_at` is when they settled it.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    ALTER TABLE threads ADD COLUMN reopened_at timestamptz, ADD COLUMN is_kept_open boolean NOT NULL DEFAULT false
  `;
  yield* sql`
    UPDATE threads t SET reopened_at = p.reopened_at FROM projects p
    WHERE p.id = t.project_id AND p.reopened_at IS NOT NULL
  `;
});
