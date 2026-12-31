import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * `credentials.changed_at`: when it got another value by hand; none if it has its first, or was changed before this was
 * written down. `credential_cards`: which credentials a call has shown the person. `shown` has their names, and by which
 * each is known as the one that was shown, but no value.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE credentials ADD COLUMN changed_at timestamptz`;
  yield* sql`
    CREATE TABLE credential_cards (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      thread_id uuid NOT NULL REFERENCES threads ON DELETE CASCADE,
      call_id text NOT NULL,
      shown jsonb NOT NULL,
      shown_at timestamptz NOT NULL,
      UNIQUE (thread_id, call_id)
    )
  `;
});
