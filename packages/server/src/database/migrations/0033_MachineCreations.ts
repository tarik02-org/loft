import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** A call within a script has its own FIFO place, but the script is what the agent can stop. */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE machine_creations (
      thread_id uuid NOT NULL,
      call_id text NOT NULL,
      left_id text NOT NULL,
      template_id uuid NOT NULL,
      provider text NOT NULL,
      since timestamptz NOT NULL,
      PRIMARY KEY (thread_id, call_id),
      FOREIGN KEY (thread_id, left_id) REFERENCES left_calls ON DELETE CASCADE
    )
  `;
});
