import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE provider_health (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    circuits jsonb NOT NULL
  )`;
  yield* sql`INSERT INTO provider_health (circuits) VALUES ('[]')`;
});
