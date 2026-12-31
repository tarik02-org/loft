import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** `attachments_also_in`: projects that have an attachment beside its own, as they began as a thread there. */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE attachments_also_in (
      attachment_id uuid REFERENCES attachments ON DELETE CASCADE,
      project_id uuid REFERENCES projects ON DELETE CASCADE,
      PRIMARY KEY (attachment_id, project_id)
    )
  `;
  yield* sql`CREATE INDEX attachments_also_in_project ON attachments_also_in (project_id)`;
});
