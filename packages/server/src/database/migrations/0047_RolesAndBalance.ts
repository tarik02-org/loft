import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * - `role` of threads: the kind of work that gave a subagent its model.
 * - `by_what_is_left` of profiles: which `balance` it is. A strategy that an older version does not know would take all
 *   profiles from it.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE threads ADD COLUMN role text`;
  yield* sql`ALTER TABLE profiles ADD COLUMN by_what_is_left boolean NOT NULL DEFAULT false`;
});
