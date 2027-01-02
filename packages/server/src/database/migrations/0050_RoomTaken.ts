import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * `tried` has `taken`, which nobody knows of what was archived before: what is tried at the moment begins anew. A pause as
 * it was "vain" ends, as that was said without it. What is on its way, and that a person was told, stays.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    UPDATE making_room SET state = state || '{"tried": {"free": 0, "taken": 0, "archived": 0, "bytes": 0}}'::jsonb
  `;
  yield* sql`
    UPDATE making_room SET state = jsonb_set(state, '{stuck,again}', '0') WHERE state->'stuck'->>'why' = 'vain'
  `;
});
