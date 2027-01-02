import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * What one request leaves for another one, which may come to another server.
 *
 * - `used_challenges`: those that a passkey has answered, by their hashes, until long after they are over.
 * - `waiting_programs`: programs that wait for a person to let them in. `secret` and `client` are hashes. `until` and
 *   `heard_at` go by the time of the database.
 * - `attempts`: when whoever tries something, such as the password, has all of their attempts back.
 * - `known_hosts`: the lines of the file `name` in the data folder, where several servers share them.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE used_challenges (
      hash text PRIMARY KEY,
      expires_at timestamptz NOT NULL
    )
  `;
  yield* sql`
    CREATE TABLE waiting_programs (
      code text PRIMARY KEY,
      name text NOT NULL,
      secret text NOT NULL UNIQUE,
      client text NOT NULL,
      resource text NOT NULL,
      is_refused boolean NOT NULL DEFAULT false,
      until timestamptz NOT NULL,
      heard_at timestamptz NOT NULL
    )
  `;
  yield* sql`
    CREATE TABLE attempts (
      at text,
      who text,
      full_at timestamptz NOT NULL,
      PRIMARY KEY (at, who)
    )
  `;
  yield* sql`
    CREATE TABLE known_hosts (
      name text,
      line text,
      PRIMARY KEY (name, line)
    )
  `;
});
