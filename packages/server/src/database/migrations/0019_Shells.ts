import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * `environments.shell` is what terminals of people begin with, and `shells` what was found there. `terminals.shell` is
 * the path of the one that runs in it. Commands from before have it in them that they read nothing.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE environments ADD COLUMN shell text, ADD COLUMN shells jsonb`;
  yield* sql`ALTER TABLE terminals ADD COLUMN shell text, ADD COLUMN reads_input boolean NOT NULL DEFAULT true`;
});
