import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * What was said is with OpenCode. Here is by what names, and what it may not have yet.
 *
 * - `servers`: the password of the server that Loft has started for an account.
 * - `sessions.there` is what OpenCode calls it, and `settled` the last message of it whose turn Loft has the end of.
 * - `messages.content`: only until the agent has read the message, which OpenCode calls `there`.
 * - `messages.has_failed`: its turn is over, as nobody could give it to the agent, which gets it with the next one.
 * - `asks`: calls of Loft's tools that wait for an answer, by the number that OpenCode has given the request.
 */
const Tables = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE plugin_opencode.servers (account text PRIMARY KEY, password text NOT NULL)`;
  yield* sql`
    CREATE TABLE plugin_opencode.sessions (
      id text PRIMARY KEY,
      harness text,
      there text,
      seed text,
      settled text
    )
  `;
  yield* sql`
    CREATE TABLE plugin_opencode.messages (
      session_id text NOT NULL REFERENCES plugin_opencode.sessions (id) ON DELETE CASCADE,
      n bigint GENERATED ALWAYS AS IDENTITY,
      id text NOT NULL,
      there text NOT NULL,
      content text,
      has_failed boolean NOT NULL DEFAULT false,
      PRIMARY KEY (session_id, id)
    )
  `;
  yield* sql`
    CREATE TABLE plugin_opencode.asks (
      session_id text NOT NULL REFERENCES plugin_opencode.sessions (id) ON DELETE CASCADE,
      call_id text NOT NULL,
      request text NOT NULL,
      PRIMARY KEY (session_id, call_id)
    )
  `;
});

export const migrations = { "0001_Tables": Tables };
