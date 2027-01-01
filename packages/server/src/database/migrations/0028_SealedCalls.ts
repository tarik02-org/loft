import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE script_calls ADD COLUMN sealed_input bytea, ADD COLUMN sealed_answer bytea`;
  yield* sql`ALTER TABLE mcp_calls ADD COLUMN sealed_output bytea`;
});
