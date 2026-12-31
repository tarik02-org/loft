import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** The version of the program that a person has chosen over the one that Loft brings. */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE harnesses ADD COLUMN chosen text`;
});
