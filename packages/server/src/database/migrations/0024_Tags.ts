import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Tags of contacts, by their accounts in services, as a contact may get more of these by itself. A word of `may_ask` with
 * a `tag` is for whoever has that, and has no `accounts` of its own.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE tagged (
      tag text NOT NULL,
      service text NOT NULL,
      place text NOT NULL,
      person_id text NOT NULL,
      name text NOT NULL,
      PRIMARY KEY (tag, service, place, person_id)
    )
  `;
  yield* sql`ALTER TABLE may_ask ADD COLUMN tag text`;
});
