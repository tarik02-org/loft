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

  const all = asKept(files(sql`true`));
  const hold = Effect.fn("WorkspaceFileStore.hold")((id: ProjectId) =>
    Effect.asVoid(sql`SELECT 1 FROM projects WHERE id = ${uuid(id)} FOR UPDATE`),
  );
  const of = Effect.fn("WorkspaceFileStore.of")((id: ProjectId) => filesOf(id, sql`true`));
  const at = Effect.fn("WorkspaceFileStore.at")((id: ProjectId, paths: ReadonlyArray<string>) =>
    filesOf(id, sql`path = ANY(${paths}::text[])`),
  );
  const inInStore = Effect.fn("WorkspaceFileStore.in")((id: ProjectId, folder: string) =>
    filesOf(id, sql`parent = ${folder}`),
  );
  const fromInStore = Effect.fn("WorkspaceFileStore.from")((id: ProjectId, path: string) => filesOf(id, from(path)));

  const takenBeside = Effect.fn("WorkspaceFileStore.takenBeside")((id: ProjectId, path: string) =>
    sql`
      SELECT count(*)::int AS count, coalesce(sum(size), 0)::float8 AS size
      FROM workspace_files WHERE project_id = ${uuid(id)} AND path <> ${path}
    `.pipe(asTaken, inserted),
  );

  const contentInStore = Effect.fn("WorkspaceFileStore.content")((id: ProjectId, path: string) =>
    sql`SELECT id::text, content FROM workspace_files WHERE project_id = ${uuid(id)} AND path = ${path}`.pipe(
      asContents,
      Effect.map(([row]) => row),
    ),
  );

  const put: WorkspaceFileStore["Service"]["put"] = Effect.fn("WorkspaceFileStore.put")(
    (project, { id, path, kind, mode, size, content, target }) =>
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
  );

  const move = Effect.fn("WorkspaceFileStore.move")((file: string, path: string) =>
    Effect.asVoid(
      sql`UPDATE workspace_files SET path = ${path}, parent = ${PosixPath.parent(path)} WHERE id = ${uuid(file)}`,
    ),
  );

  const change: WorkspaceFileStore["Service"]["change"] = Effect.fn("WorkspaceFileStore.change")(
    (id, path, { mode = null, modifiedAt = null }) =>
      Effect.asVoid(sql`
      UPDATE workspace_files SET mode = coalesce(${mode}::int, mode),
        modified_at = coalesce(${timeOf(modifiedAt)}, modified_at)
      WHERE project_id = ${uuid(id)} AND path = ${path}
    `),
  );

  const remove = Effect.fn("WorkspaceFileStore.remove")((id: ProjectId, path: string) =>
    Effect.asVoid(sql`DELETE FROM workspace_files WHERE project_id = ${uuid(id)} AND ${from(path)}`),
  );

  const removeAll = Effect.fn("WorkspaceFileStore.removeAll")((id: ProjectId) =>
    Effect.asVoid(sql`DELETE FROM workspace_files WHERE project_id = ${uuid(id)}`),
  );

  const key = Effect.fn("WorkspaceFileStore.key")((id: ProjectId) =>
    Effect.map(asKeys(sql`SELECT sealed FROM workspace_keys WHERE project_id = ${uuid(id)}`), ([row]) => row?.sealed),
  );

  const addKey = Effect.fn("WorkspaceFileStore.addKey")((id: ProjectId, sealed: Uint8Array) =>
    Effect.asVoid(
      sql`INSERT INTO workspace_keys (project_id, sealed) VALUES (${id}, ${sealed}) ON CONFLICT DO NOTHING`,
    ),
  );

  return WorkspaceFileStore.of({
    all,
    hold,
    of,
    at,
    in: inInStore,
    from: fromInStore,
    takenBeside,
    content: contentInStore,
    put,
    move,
    change,
    remove,
    removeAll,
    key,
    addKey,
  });
});

export const WorkspaceFileStoreLive = Layer.effect(WorkspaceFileStore, makeWorkspaceFileStore());
