import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * `machine_waits`: agents that were refused a machine, as all on its server are away or as many are awake as may be.
 * - `environment_id`: which one; none for a new one.
 * - `ceiling`: whose word from outside stands behind the call that was refused.
 * - `since`: who was refused first comes first.
 * - `told_at`: since when it knows that it can have one now, whose place is kept for it for a while.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE machine_waits (
      thread_id uuid PRIMARY KEY REFERENCES threads ON DELETE CASCADE,
      environment_id uuid REFERENCES environments ON DELETE CASCADE,
      project_id uuid REFERENCES projects ON DELETE CASCADE,
      provider text NOT NULL,
      ceiling jsonb,
      since timestamptz NOT NULL,
      told_at timestamptz
    )
  `;
  yield* sql`CREATE INDEX machine_waits_environment ON machine_waits (environment_id)`;
  yield* sql`CREATE INDEX machine_waits_project ON machine_waits (project_id)`;
});
