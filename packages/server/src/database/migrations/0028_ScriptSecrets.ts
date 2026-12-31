import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // Ephemeral encrypted secrets held by a running script, referenced only by opaque handles.
  yield* sql`
    CREATE TABLE script_secrets (
      thread_id uuid NOT NULL,
      call_id text NOT NULL,
      handle_id text NOT NULL,
      what text NOT NULL,
      sealed bytea NOT NULL,
      PRIMARY KEY (thread_id, call_id, handle_id),
      FOREIGN KEY (thread_id, call_id) REFERENCES scripts (thread_id, call_id) ON DELETE CASCADE
    )
  `;
});
