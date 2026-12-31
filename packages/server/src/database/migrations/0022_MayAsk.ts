import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * What others may ask agents for, in the person's words. `accounts` are those of whoever it is for, in services, and `name`
 * what the person calls them. It goes with its project: without one it would hold everywhere.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE may_ask (
      id uuid PRIMARY KEY,
      words text NOT NULL,
      name text NOT NULL,
      accounts jsonb NOT NULL,
      project_id uuid REFERENCES projects ON DELETE CASCADE,
      said_at timestamptz NOT NULL
    )
  `;
});
