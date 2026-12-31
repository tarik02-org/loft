import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * - `projects.reopened_at`: when a person last wrote in the project itself or reopened it. What its work had come to before
 *   does not settle it.
 * - `machines.checkouts`: what there was only there in its checkouts as it was put to sleep, as `LeftCheckout` has it.
 *   Nothing while it is awake, or if nobody could look.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE projects ADD COLUMN reopened_at timestamptz`;
  yield* sql`ALTER TABLE machines ADD COLUMN checkouts jsonb`;
});
