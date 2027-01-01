import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE applied_upgrades (
      id text PRIMARY KEY,
      kind text NOT NULL CHECK (kind IN ('upgrade', 'cleanup')),
      applied_at timestamptz NOT NULL
    )
  `;
});
