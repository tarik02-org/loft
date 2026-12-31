import { inserted } from "@loft/database/statements";
import { now, timeOf } from "@loft/database/time";
import { millisOf, rows, uuid } from "@loft/database/Store";
import type { ProjectId } from "@loft/domain/Project";
import * as PosixPath from "@loft/utils/PosixPath";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import { FileAt, KeptFile, WorkspaceFileStore } from "./WorkspaceFileStore.ts";

const asFiles = rows(FileAt);
const asKept = rows(KeptFile);
const asTaken = rows(Schema.Struct({ count: Schema.Int, size: Schema.Finite }));
const asContents = rows(Schema.Struct({ id: Schema.String, content: Schema.NullOr(Schema.Uint8Array) }));
const asKeys = rows(Schema.Struct({ sealed: Schema.Uint8Array }));

export const makeWorkspaceFileStore = Effect.fn("makeWorkspaceFileStore")(function* () {
  const sql = yield* SqlClient.SqlClient;

  const files = (condition: Statement.Fragment) => sql`
    SELECT id::text, project_id::text AS "projectId", path, kind, size::float8 AS size, mode, target,
      ${millisOf(sql, "modified_at")} AS "modifiedAt"
    FROM workspace_files WHERE ${condition} ORDER BY path COLLATE "C"
  `;
  const filesOf = (id: ProjectId, condition: Statement.Fragment) =>
    asFiles(files(sql`project_id = ${uuid(id)} AND ${condition}`));
  const from = (path: string) => sql`(path = ${path} OR starts_with(path, ${`${path}/`}))`;

  return WorkspaceFileStore.of({
    all: asKept(files(sql`true`)),
    hold: (id) => Effect.asVoid(sql`SELECT 1 FROM projects WHERE id = ${uuid(id)} FOR UPDATE`),
    of: (id) => filesOf(id, sql`true`),
    at: (id, paths) => filesOf(id, sql`path = ANY(${paths}::text[])`),
    in: (id, folder) => filesOf(id, sql`parent = ${folder}`),
    from: (id, path) => filesOf(id, from(path)),
    takenBeside: (id, path) =>
      sql`
        SELECT count(*)::int AS count, coalesce(sum(size), 0)::float8 AS size
        FROM workspace_files WHERE project_id = ${uuid(id)} AND path <> ${path}
      `.pipe(asTaken, inserted),
    content: (id, path) =>
      sql`SELECT id::text, content FROM workspace_files WHERE project_id = ${uuid(id)} AND path = ${path}`.pipe(
        asContents,
        Effect.map(([row]) => row),
      ),
    put: (project, { id, path, kind, mode, size, content, target }) =>
      Effect.flatMap(now, (time) =>
        Effect.asVoid(sql`
          INSERT INTO workspace_files (
            id, project_id, path, parent, kind, mode, size, content, target, modified_at
          ) VALUES (
            ${id}, ${project}, ${path}, ${PosixPath.parent(path)}, ${kind}, ${mode}, ${size}, ${content}, ${target},
            ${time}
          ) ON CONFLICT (project_id, path) DO UPDATE SET
            id = excluded.id, size = excluded.size, content = excluded.content, mode = excluded.mode,
            modified_at = excluded.modified_at
        `),
      ),
    move: (file, path) =>
      Effect.asVoid(
        sql`UPDATE workspace_files SET path = ${path}, parent = ${PosixPath.parent(path)} WHERE id = ${uuid(file)}`,
      ),
    change: (id, path, { mode = null, modifiedAt = null }) =>
      Effect.asVoid(sql`
        UPDATE workspace_files SET mode = coalesce(${mode}::int, mode),
          modified_at = coalesce(${timeOf(modifiedAt)}, modified_at)
        WHERE project_id = ${uuid(id)} AND path = ${path}
      `),
    remove: (id, path) =>
      Effect.asVoid(sql`DELETE FROM workspace_files WHERE project_id = ${uuid(id)} AND ${from(path)}`),
    removeAll: (id) => Effect.asVoid(sql`DELETE FROM workspace_files WHERE project_id = ${uuid(id)}`),
    key: (id) =>
      Effect.map(asKeys(sql`SELECT sealed FROM workspace_keys WHERE project_id = ${uuid(id)}`), ([row]) => row?.sealed),
    addKey: (id, sealed) =>
      Effect.asVoid(
        sql`INSERT INTO workspace_keys (project_id, sealed) VALUES (${id}, ${sealed}) ON CONFLICT DO NOTHING`,
      ),
  });
});

export const WorkspaceFileStoreLive = Layer.effect(WorkspaceFileStore, makeWorkspaceFileStore());
