import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** Which `balance` it is. A strategy that an older version does not know would take all profiles from it. */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE profiles ADD COLUMN by_what_is_left boolean NOT NULL DEFAULT false`;
});
