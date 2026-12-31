import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** What a machine becomes once it is archived: that of its template by now, and whether it is wanted awake then. */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE machines ADD COLUMN renewing jsonb`;
});
