import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * The SDK's record of each session, line by line as it wrote them, and the messages that it is still to be given.
 *
 * - `sessions.paused_at`: the line that a server which was told to stop has left a turn at, until another one has gone on
 *   from there.
 * - `sessions.model`: that of the last program, for what it did that Loft was not told of before the server stopped.
 * - `sessions.harness`: the program that somebody signed in to which has the record. Then the lines here say something
 *   only until their turn is over, and `line` is the last one before it that somebody said. `fork_of` and `fork_at` are
 *   what such a session begins with.
 */
const Tables = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE plugin_claude.sessions (
      id text PRIMARY KEY,
      seed text,
      settled bigint NOT NULL DEFAULT 0,
      paused_at text,
      model jsonb,
      harness text,
      line text,
      fork_of text,
      fork_at text
    )
  `;
  // Text and not JSON: PostgreSQL's would refuse a NUL character in what a tool printed.
  yield* sql`
    CREATE TABLE plugin_claude.entries (
      session_id text NOT NULL REFERENCES plugin_claude.sessions (id) ON DELETE CASCADE,
      n bigint GENERATED ALWAYS AS IDENTITY,
      subpath text NOT NULL,
      uuid text,
      message_uuid text,
      entry text NOT NULL,
      PRIMARY KEY (session_id, n)
    )
  `;
  yield* sql`CREATE UNIQUE INDEX entries_uuid ON plugin_claude.entries (session_id, subpath, uuid)`;
  yield* sql`
    CREATE TABLE plugin_claude.messages (
      session_id text NOT NULL REFERENCES plugin_claude.sessions (id) ON DELETE CASCADE,
      n bigint GENERATED ALWAYS AS IDENTITY,
      id text NOT NULL,
      uuid text NOT NULL,
      content text,
      PRIMARY KEY (session_id, id)
    )
  `;
});

/**
 * A place for the pictures of lines apart from them. `contents` has the bytes of each once, and `entry_parts` where in the
 * text of a line their base64 goes back. `whole_entries` lists the lines from before, until the server has shortened
 * them, and is of no more use then.
 */
const Parts = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE plugin_claude.contents (hash bytea PRIMARY KEY, bytes bytea NOT NULL)`;
  // Pictures are compressed already.
  yield* sql`ALTER TABLE plugin_claude.contents ALTER COLUMN bytes SET STORAGE EXTERNAL`;
  yield* sql`
    CREATE TABLE plugin_claude.whole_entries (
      session_id text NOT NULL,
      entry bigint NOT NULL,
      PRIMARY KEY (session_id, entry)
    )
  `;
  // It looks at their sizes alone: to read them all takes longer than an update may.
  yield* sql`
    INSERT INTO plugin_claude.whole_entries (session_id, entry)
    SELECT e.session_id, e.n FROM plugin_claude.entries e JOIN plugin_claude.sessions s ON s.id = e.session_id
    WHERE s.harness IS NULL AND pg_column_size(e.entry) > 7000
  `;
  yield* sql`
    CREATE TABLE plugin_claude.entry_parts (
      session_id text NOT NULL REFERENCES plugin_claude.sessions (id) ON DELETE CASCADE,
      entry bigint NOT NULL,
      hash bytea NOT NULL REFERENCES plugin_claude.contents (hash),
      places integer[] NOT NULL,
      PRIMARY KEY (session_id, entry, hash)
    )
  `;
  yield* sql`CREATE INDEX entry_parts_by_hash ON plugin_claude.entry_parts (hash)`;
});

export const migrations = { "0001_Tables": Tables, "0002_Parts": Parts };
