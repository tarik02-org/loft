import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** What nobody is asked any more to always allow in a project, by what a rule would speak of: `Thing` in the domain. */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE allow_offers_answered (
      project_id uuid REFERENCES projects ON DELETE CASCADE,
      thing jsonb,
      PRIMARY KEY (project_id, thing)
    )
  `;
});
