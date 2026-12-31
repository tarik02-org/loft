import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** The repository whose releases have the program, for one that is not from its maker: `HarnessRepository` in the domain. */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE harnesses ADD COLUMN repository jsonb`;
});
