import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * `requests.goes_on_at`: until when the agent waits, and `left_at` when it went on without an answer. `told_at` is when it was told of one that came after
 * that, and `used_by` the call that has used it. `call_mark` is a hash of what the call was made with, and
 * `behind` the IDs of those who had a hand in it. `held_until` is until when that time stands
 * still, as the person is there, and `held_for` how long it has in all, which `goes_on_at` has in it.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    ALTER TABLE requests ADD COLUMN call_mark text, ADD COLUMN behind text[], ADD COLUMN goes_on_at timestamptz, ADD COLUMN left_at timestamptz, ADD COLUMN told_at timestamptz,
      ADD COLUMN used_by text, ADD COLUMN held_until timestamptz, ADD COLUMN held_for interval NOT NULL DEFAULT '0'
  `;
});
