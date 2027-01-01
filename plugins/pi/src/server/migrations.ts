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

export const migrations = { "0001_Tables": createTables, "0002_Revisions": Revisions };
