import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * - `threads.queued_at`: since when it waits for its turn to begin, as the agent that started it has as many at work as it
 *   may.
 * - `threads.queued_for`: what of access is asked again before it does, as a kind of action: `project.start`.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE threads ADD COLUMN queued_at timestamptz, ADD COLUMN queued_for text`;
  yield* sql`CREATE INDEX threads_queued ON threads (queued_at) WHERE queued_at IS NOT NULL`;
});
