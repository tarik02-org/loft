import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * `queued` is what a person has asked of a machine together with others, until its turn comes, and `asked_by` the request
 * that said so last.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE machines ADD COLUMN queued jsonb, ADD COLUMN asked_by uuid`;
});
