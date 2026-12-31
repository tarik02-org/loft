import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** `appearance.answered_questions`: whether answered questions are a `message` of the person or a `row`. */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE appearance ADD COLUMN answered_questions text NOT NULL DEFAULT 'message'`;
});
