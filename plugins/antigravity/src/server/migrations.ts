import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * What was said is with Antigravity. Here is by what name, and what it may not have yet.
 *
 * - `sessions.there` is what it calls the conversation.
 * - `messages.content`: only until the turn is over that the message began or came into.
 * - `messages.is_sent`: the agent may have it, which only the conversation says for sure after a cut.
 * - `messages.has_failed`: its turn is over, as nobody could give it to the agent, which gets it with the next one.
 */
const Tables = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE plugin_antigravity.sessions (id text PRIMARY KEY, harness text, there text, seed text)`;
  yield* sql`
    CREATE TABLE plugin_antigravity.messages (
      session_id text NOT NULL REFERENCES plugin_antigravity.sessions (id) ON DELETE CASCADE,
      n bigint GENERATED ALWAYS AS IDENTITY,
      id text NOT NULL,
      content text,
      is_sent boolean NOT NULL DEFAULT false,
      has_failed boolean NOT NULL DEFAULT false,
      PRIMARY KEY (session_id, id)
    )
  `;
});

export const migrations = { "0001_Tables": Tables };
