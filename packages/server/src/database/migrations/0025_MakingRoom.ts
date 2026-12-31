import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * `making_room`: what Loft does to have room where a provider makes machines, or did last. `machines.archived_early` is of
 * those that went into the archive for it.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE making_room (provider text PRIMARY KEY, state jsonb NOT NULL)`;
  yield* sql`ALTER TABLE machines ADD COLUMN archived_early boolean NOT NULL DEFAULT false`;
});
