import { uuid } from "@loft/database/Store";
import type { ProjectId } from "@loft/domain/Project";
import type * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

/** What is said for a project, with its environments: `ref`, `is_here` and `by`. */
export const wordsOfProject = (sql: SqlClient.SqlClient, id: Statement.Fragment) => sql`
  SELECT ref, is_here, by FROM project_equipment WHERE project_id = ${id}
  UNION ALL
  SELECT 'env/' || n.name, true, 'person'
  FROM project_environments e JOIN environments n ON n.id = e.environment_id WHERE e.project_id = ${id}
`;

/**
 * What any thread of a project has that its project may not have: by its own words, or from the work that it was begun
 * from. Only those that were begun from another project are followed there: from the same one, there is nothing more.
 * Environments stay in the project of the other one. For one thread it is `inheritedIn` that says so, and this has to say
 * the same.
 */
export const wordsWithin = (sql: SqlClient.SqlClient, id: ProjectId) => sql`
  SELECT a.ref, a.is_here, a.by FROM thread_equipment a JOIN threads t ON t.id = a.thread_id
  WHERE t.project_id = ${uuid(id)} AND a.is_here
  UNION
  SELECT ref, is_here, by FROM (
    WITH RECURSIVE line AS (
      SELECT t.id AS begun, t.id, t.parent_id, t.started_by, t.project_id, 0 AS far
      FROM threads t JOIN threads s ON s.id = t.started_by AND s.project_id <> t.project_id
      WHERE t.project_id = ${uuid(id)}
      UNION ALL
      SELECT l.begun, t.id, t.parent_id, t.started_by, t.project_id, l.far + 1
      FROM threads t JOIN line l ON t.id = coalesce(l.parent_id, l.started_by)
    )
    SELECT DISTINCT ON (l.begun, w.ref) l.far, w.ref, w.is_here, w.by
    FROM line l CROSS JOIN LATERAL (
      SELECT a.ref, a.is_here, a.by, 0 AS place FROM thread_equipment a WHERE a.thread_id = l.id
      UNION ALL SELECT p.ref, p.is_here, p.by, 1 FROM (${wordsOfProject(sql, sql`l.project_id`)}) p
    ) w
    WHERE l.parent_id IS NULL ORDER BY l.begun, w.ref, l.far, w.place
  ) nearest WHERE is_here AND far > 0 AND NOT starts_with(ref, 'env/')
`;
