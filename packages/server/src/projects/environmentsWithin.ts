import { uuid } from "@loft/database/Store";
import type { ProjectId } from "@loft/domain/Project";
import type * as SqlClient from "effect/sql/SqlClient";

import { wordsWithin } from "./wordsWithin.ts";

/**
 * The IDs of the environments that a project has, or that any thread of it has alone or from its work. What a project keeps of
 * environments, such as folders, is the same for all of its threads.
 */
export const environmentsWithin = (sql: SqlClient.SqlClient, id: ProjectId) => sql`
  SELECT environment_id FROM project_environments WHERE project_id = ${uuid(id)}
  UNION SELECT e.id FROM (${wordsWithin(sql, id)}) w
    JOIN environments e ON w.ref = 'env/' || e.name AND e.removed_at IS NULL
`;
