import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * A thread had the environments of the one in another project that it was started from, and has them no longer. Those that
 * are there may have their work in one, so each gets a word of its own in `thread_equipment` for what it had.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    INSERT INTO thread_equipment (thread_id, ref, is_here, by)
    SELECT begun, ref, true, by FROM (
      WITH RECURSIVE line AS (
        SELECT t.id AS begun, t.id, t.parent_id, t.started_by, t.project_id, 0 AS far
        FROM threads t JOIN threads s ON s.id = t.started_by AND s.project_id <> t.project_id
        UNION ALL
        SELECT l.begun, t.id, t.parent_id, t.started_by, t.project_id, l.far + 1
        FROM threads t JOIN line l ON t.id = coalesce(l.parent_id, l.started_by)
      )
      SELECT DISTINCT ON (l.begun, w.ref) l.begun, l.far, w.ref, w.is_here, w.by
      FROM line l CROSS JOIN LATERAL (
        SELECT a.ref, a.is_here, a.by, 0 AS place FROM thread_equipment a WHERE a.thread_id = l.id
        UNION ALL SELECT p.ref, p.is_here, p.by, 1 FROM project_equipment p WHERE p.project_id = l.project_id
        UNION ALL SELECT 'env/' || n.name, true, 'person', 1
        FROM project_environments e JOIN environments n ON n.id = e.environment_id AND n.removed_at IS NULL
        WHERE e.project_id = l.project_id
      ) w
      WHERE l.parent_id IS NULL AND starts_with(w.ref, 'env/') ORDER BY l.begun, w.ref, l.far, w.place
    ) nearest WHERE is_here AND far > 0
    ON CONFLICT DO NOTHING
  `;
});
