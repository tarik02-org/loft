import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** What people and agents keep: files, and what a person has begun and not sent. */
export const kept = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  // A copy has a `file_id`. One with a `path` is a link to a file in an environment: `modified_at` is when that had
  // changed last, in milliseconds since the epoch, and `size` what it had then. `environment_id` is empty once the
  // environment is removed, and `environment` still says how it was called. One with neither is gone. `kept_at` is when
  // a link became a copy, from when on its age counts. `call_id` is the agent's call that saved the file, which may be
  // one that a script made. `project_id` is empty until the message it is written for is sent. `seen_on` is of an
  // image that only calls showed to an agent, and that nobody sent or saved: the first day of that, by which its path
  // goes. The day is that of the server's time zone.
  yield* sql`
    CREATE TABLE attachments (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      project_id uuid REFERENCES projects ON DELETE CASCADE,
      name text NOT NULL,
      mime_type text NOT NULL,
      size bigint NOT NULL,
      created_at timestamptz NOT NULL,
      thread_id uuid REFERENCES threads ON DELETE SET NULL,
      call_id text,
      file_id uuid REFERENCES stored_files,
      environment_id uuid REFERENCES environments ON DELETE SET NULL,
      environment text,
      path text,
      modified_at double precision,
      kept_at timestamptz,
      seen_on date
    )
  `;
  yield* sql`CREATE INDEX attachments_file ON attachments (file_id)`;
  yield* sql`CREATE INDEX attachments_environment ON attachments (environment_id) WHERE environment_id IS NOT NULL`;
  yield* sql`CREATE INDEX attachments_project ON attachments (project_id)`;
  yield* sql`CREATE INDEX attachments_thread ON attachments (thread_id) WHERE thread_id IS NOT NULL`;

  // The images that calls showed to their agents, in the order `nth` of each call. An equal one is one attachment in a
  // project, however often it was seen.
  yield* sql`
    CREATE TABLE seen_images (
      thread_id uuid NOT NULL REFERENCES threads ON DELETE CASCADE,
      call_id text NOT NULL,
      attachment_id uuid NOT NULL REFERENCES attachments ON DELETE CASCADE,
      nth int NOT NULL,
      PRIMARY KEY (thread_id, call_id, attachment_id)
    )
  `;
  yield* sql`CREATE INDEX seen_images_attachment ON seen_images (attachment_id)`;

  // A new thread, or a form. `value` is JSON as text, as PostgreSQL's own refuses some characters, and so is `others`,
  // a list of what was written of the same draft elsewhere at the same time. One that was sent or removed has
  // `removed_at`.
  yield* sql`
    CREATE TABLE drafts (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      kind text NOT NULL,
      value text NOT NULL,
      others text,
      removed_at timestamptz
    )
  `;
  yield* sql`CREATE INDEX drafts_removed ON drafts (removed_at) WHERE removed_at IS NOT NULL`;
});
