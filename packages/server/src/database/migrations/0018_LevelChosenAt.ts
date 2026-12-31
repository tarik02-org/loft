import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * `threads.level_chosen_at`: when the person chose the level of a thread by hand. Nothing for those there are: nobody
 * knows of them whether it was an agent.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE threads ADD COLUMN level_chosen_at timestamptz`;
});
