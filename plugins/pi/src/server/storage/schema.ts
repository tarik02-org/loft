import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Pi Durable's records, every session in the same tables under its `session_id`. Records are `json`, not `jsonb`: Pi
 * expects its JSON back as written (key order, escaped NUL and lone surrogates).
 */
export const createTables = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE plugin_pi.sessions (
      id text PRIMARY KEY,
      next_id bigint NOT NULL DEFAULT 2,
      next_seq bigint NOT NULL DEFAULT 1
    )
  `;
  yield* sql`
    CREATE TABLE plugin_pi.record_ids (
      session_id text NOT NULL REFERENCES plugin_pi.sessions ON DELETE CASCADE,
      id bigint NOT NULL,
      record_type text NOT NULL CHECK (record_type IN ('conversation', 'entry', 'task', 'submission', 'document')),
      PRIMARY KEY (session_id, id)
    )
  `;
  yield* sql`
    CREATE TABLE plugin_pi.conversations (
      session_id text NOT NULL REFERENCES plugin_pi.sessions ON DELETE CASCADE,
      id bigint NOT NULL,
      owner_conversation_id bigint,
      owner_task_id bigint,
      record json NOT NULL,
      PRIMARY KEY (session_id, id)
    )
  `;
  yield* sql`
    CREATE TABLE plugin_pi.entries (
      session_id text NOT NULL REFERENCES plugin_pi.sessions ON DELETE CASCADE,
      id bigint NOT NULL,
      conversation_id bigint NOT NULL,
      head bigint,
      commit_seq bigint NOT NULL,
      record json NOT NULL,
      PRIMARY KEY (session_id, id)
    )
  `;
  yield* sql`CREATE INDEX entries_by_conversation ON plugin_pi.entries (session_id, conversation_id, id)`;
  yield* sql`
    CREATE INDEX entry_heads ON plugin_pi.entries (session_id, conversation_id, id) WHERE head IS NOT NULL
  `;
  yield* sql`
    CREATE TABLE plugin_pi.tasks (
      session_id text NOT NULL REFERENCES plugin_pi.sessions ON DELETE CASCADE,
      id bigint NOT NULL,
      conversation_id bigint NOT NULL,
      kind text NOT NULL,
      status text NOT NULL,
      abort_requested boolean NOT NULL,
      background boolean NOT NULL,
      record json NOT NULL,
      PRIMARY KEY (session_id, id)
    )
  `;
  yield* sql`CREATE INDEX tasks_by_status ON plugin_pi.tasks (session_id, status, id)`;
  yield* sql`CREATE INDEX tasks_by_conversation ON plugin_pi.tasks (session_id, conversation_id, id)`;
  yield* sql`
    CREATE TABLE plugin_pi.submissions (
      session_id text NOT NULL REFERENCES plugin_pi.sessions ON DELETE CASCADE,
      id bigint NOT NULL,
      conversation_id bigint NOT NULL,
      request_id text,
      status text NOT NULL,
      record json NOT NULL,
      PRIMARY KEY (session_id, id)
    )
  `;
  yield* sql`CREATE INDEX submissions_by_request ON plugin_pi.submissions (session_id, conversation_id, request_id)`;
  yield* sql`CREATE INDEX submissions_by_status ON plugin_pi.submissions (session_id, status, id)`;
  yield* sql`
    CREATE TABLE plugin_pi.documents (
      session_id text NOT NULL REFERENCES plugin_pi.sessions ON DELETE CASCADE,
      id bigint NOT NULL,
      kind text NOT NULL,
      family smallint NOT NULL,
      key_value text NOT NULL,
      scope_kind text NOT NULL,
      owner_id bigint NOT NULL,
      created_at bigint NOT NULL,
      retired_at bigint,
      record json NOT NULL,
      PRIMARY KEY (session_id, id)
    )
  `;
  yield* sql`
    CREATE INDEX documents_by_address
    ON plugin_pi.documents (session_id, scope_kind, owner_id, kind, family, key_value, created_at DESC)
  `;
  yield* sql`
    CREATE TABLE plugin_pi.document_revisions (
      session_id text NOT NULL REFERENCES plugin_pi.sessions ON DELETE CASCADE,
      document_id bigint NOT NULL,
      seq bigint NOT NULL,
      kind text NOT NULL CHECK (kind IN ('base', 'delta')),
      version integer NOT NULL,
      content json NOT NULL,
      PRIMARY KEY (session_id, document_id, seq)
    )
  `;
});
