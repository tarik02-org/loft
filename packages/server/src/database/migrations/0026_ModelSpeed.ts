import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE profiles ADD COLUMN speed text NOT NULL DEFAULT 'normal'`;
  yield* sql`ALTER TABLE threads ADD COLUMN speed text NOT NULL DEFAULT 'normal'`;
  yield* sql`ALTER TABLE engine_sessions ADD COLUMN speed text NOT NULL DEFAULT 'normal'`;
});
