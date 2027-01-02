import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { createTables } from "./storage/schema.ts";

const Revisions = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // Keep unreachable content for recovery, no longer than its session.
  yield* sql`
    CREATE TABLE plugin_pi.orphan_revisions (
      LIKE plugin_pi.document_revisions INCLUDING INDEXES,
      FOREIGN KEY (session_id) REFERENCES plugin_pi.sessions ON DELETE CASCADE
    )
  `;
  yield* sql`
    WITH missing AS (
      DELETE FROM plugin_pi.document_revisions r WHERE NOT EXISTS (
        SELECT 1 FROM plugin_pi.documents d WHERE d.session_id = r.session_id AND d.id = r.document_id
      ) RETURNING *
    ) INSERT INTO plugin_pi.orphan_revisions SELECT * FROM missing
  `;
  yield* sql`
    ALTER TABLE plugin_pi.document_revisions
      DROP CONSTRAINT document_revisions_session_id_fkey,
      ADD FOREIGN KEY (session_id, document_id) REFERENCES plugin_pi.documents (session_id, id)
        ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED
  `;
});

/**
 * A place for the pictures of lines apart from them. `contents` has the bytes of each once, and `entry_parts` where in the
 * text of a line their base64 goes back. `whole_entries` lists the lines from before, until the server has shortened
 * them, and is of no more use then.
 */
const Parts = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE plugin_pi.contents (hash bytea PRIMARY KEY, bytes bytea NOT NULL)`;
  // Pictures are compressed already.
  yield* sql`ALTER TABLE plugin_pi.contents ALTER COLUMN bytes SET STORAGE EXTERNAL`;
  yield* sql`
    CREATE TABLE plugin_pi.whole_entries (
      session_id text NOT NULL,
      entry bigint NOT NULL,
      PRIMARY KEY (session_id, entry)
    )
  `;
  // It looks at their sizes alone: to read them all takes longer than an update may.
  yield* sql`
    INSERT INTO plugin_pi.whole_entries (session_id, entry)
    SELECT session_id, id FROM plugin_pi.entries WHERE pg_column_size(record) > 7000
  `;
  yield* sql`
    CREATE TABLE plugin_pi.entry_parts (
      session_id text NOT NULL REFERENCES plugin_pi.sessions (id) ON DELETE CASCADE,
      entry bigint NOT NULL,
      hash bytea NOT NULL REFERENCES plugin_pi.contents (hash),
      places integer[] NOT NULL,
      PRIMARY KEY (session_id, entry, hash)
    )
  `;
  yield* sql`CREATE INDEX entry_parts_by_hash ON plugin_pi.entry_parts (hash)`;
});

export const migrations = { "0001_Tables": createTables, "0002_Revisions": Revisions, "0003_Parts": Parts };
