import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** What the template of a machine said when it was made, as its own `spec` may change since then. */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE machines ADD COLUMN from_template jsonb`;
});
