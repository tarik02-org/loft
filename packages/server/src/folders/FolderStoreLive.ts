import { rows, uuid } from "@loft/database/Store";
import { now } from "@loft/database/time";
import { inserted } from "@loft/database/statements";
import { FolderId, ProjectFolder } from "@loft/domain/ProjectFolder";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import { environmentsWithin } from "../projects/environmentsWithin.ts";
import { FolderStore, StoredFolder } from "./FolderStore.ts";

// None is left out as broken: the database itself refuses in each column what the schema would.
const asStored = rows(StoredFolder);
const asShown = rows(ProjectFolder);
const asIds = rows(Schema.Struct({ id: FolderId }));

export const makeFolderStore = Effect.fn("makeFolderStore")(function* () {
  const sql = yield* SqlClient.SqlClient;

  /** The only one is the main one, without a word. */
  const statement = (condition: Statement.Fragment) => sql`
    SELECT f.id::text, f.project_id::text AS "projectId", f.environment_id::text AS "environmentId", f.path,
      f.is_repository AS "isRepository", f.remote, f.hidden AS "isHidden", f.by_agent AS "isByAgent",
      f.is_main OR NOT f.hidden AND NOT EXISTS (
        SELECT 1 FROM project_folders o WHERE o.project_id = f.project_id AND o.environment_id = f.environment_id
          AND o.id <> f.id AND NOT o.hidden
      ) AS "isMain"
    FROM project_folders f WHERE ${condition} ORDER BY f.created_at, f.path
  `;
  const stored = (condition: Statement.Fragment) => asStored(statement(condition));

  return FolderStore.of({
    all: stored(sql`true`),
    shown: (id) =>
      statement(sql`
        NOT f.hidden AND f.project_id = ${uuid(id)} AND f.environment_id IN (${environmentsWithin(sql, id)})
      `).pipe(asShown),
    at: (id) => stored(sql`NOT f.hidden AND f.environment_id = ${id}`),
    ofProjectAt: (id, environmentId) => stored(sql`f.project_id = ${uuid(id)} AND f.environment_id = ${environmentId}`),
    get: (id) => Effect.map(stored(sql`f.id = ${uuid(id)}`), ([folder]) => folder),
    turn: Effect.fn("FolderStore.turn")(function* (id) {
      const found = yield* sql`SELECT 1 FROM projects WHERE id = ${uuid(id)} FOR NO KEY UPDATE`;
      return found.length > 0;
    }),
    put: Effect.fn("FolderStore.put")(function* (projectId, { environmentId, path, remote, isRepository }, by) {
      const { id } = yield* sql`
        INSERT INTO project_folders (project_id, environment_id, path, remote, is_repository, by_agent, created_at)
        VALUES (${projectId}, ${environmentId}, ${path}, ${remote}, ${isRepository}, ${by === "agent"}, ${yield* now})
        ON CONFLICT (project_id, environment_id, path) DO UPDATE SET
          remote = excluded.remote, is_repository = excluded.is_repository, hidden = false,
          by_agent = project_folders.by_agent AND excluded.by_agent
        RETURNING id::text
      `.pipe(asIds, inserted);
      return id;
    }),
    setMain: Effect.fn("FolderStore.setMain")(function* (id) {
      yield* sql`
        UPDATE project_folders o SET is_main = false FROM project_folders f
        WHERE f.id = ${uuid(id)} AND NOT f.hidden AND o.project_id = f.project_id
          AND o.environment_id = f.environment_id AND o.is_main AND o.id <> f.id
      `;
      const found = yield* sql`
        UPDATE project_folders SET is_main = true WHERE id = ${uuid(id)} AND NOT hidden RETURNING id
      `;
      return found.length > 0;
    }, sql.withTransaction),
    hide: Effect.fn("FolderStore.hide")(function* (id) {
      yield* sql`UPDATE project_folders SET hidden = true, is_main = false WHERE id = ${uuid(id)}`;
    }),
    remove: Effect.fn("FolderStore.remove")(function* (id) {
      yield* sql`DELETE FROM project_folders WHERE id = ${uuid(id)}`;
    }),
  });
});

export const FolderStoreLive = Layer.effect(FolderStore, makeFolderStore());
