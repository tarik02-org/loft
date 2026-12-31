import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`UPDATE machines SET from_template = spec WHERE from_template IS NULL`;
  yield* sql`ALTER TABLE machines ALTER COLUMN from_template SET NOT NULL`;
});
