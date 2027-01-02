import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * - `provider_limits`: how many turns may be at work at a provider, and with single models of it.
 * - `turn_slots`: the turns where a limit counts, at work or in line. Only for as long as `server` has the thread.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE provider_limits (
      provider text PRIMARY KEY,
      limits jsonb NOT NULL
    )
  `;
  yield* sql`
    CREATE TABLE turn_slots (
      thread_id uuid PRIMARY KEY REFERENCES threads ON DELETE CASCADE,
      model text NOT NULL,
      state text NOT NULL,
      turn_for text NOT NULL,
      since timestamptz NOT NULL,
      server text NOT NULL
    )
  `;
});
