import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * `credentials.project_id`: the project that it belongs to, and is gone with. It is in no zone then, so a version before
 * this gives it to nobody.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE credentials ADD COLUMN project_id uuid REFERENCES projects ON DELETE CASCADE`;
  yield* sql`CREATE INDEX credentials_of_project ON credentials (project_id)`;
});
