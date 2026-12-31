import { refusedAsSecond, refusedByOthers } from "@loft/database/testing/refused";
import type { ProjectId } from "@loft/domain/Project";
import * as PosixPath from "@loft/utils/PosixPath";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { WorkspaceFileStore } from "./WorkspaceFileStore.ts";
import type { FileAt, KeptFile } from "./WorkspaceFileStore.ts";

interface WorkspaceRow extends KeptFile {
  readonly content: Uint8Array | null;
}
export interface WorkspaceRows {
  /** By their IDs. */
  readonly files: Map<string, WorkspaceRow>;
  readonly keys: Map<ProjectId, Uint8Array>;
}
export const makeWorkspaceRows = (): WorkspaceRows => ({ files: new Map(), keys: new Map() });

const kept = ({ content: _content, ...row }: WorkspaceRow): KeptFile => row;
const shown = (row: WorkspaceRow): FileAt => {
  const { projectId: _projectId, ...file } = kept(row);
  return file;
};
const byPath = (one: WorkspaceRow, other: WorkspaceRow) => (one.path < other.path ? -1 : 1);
const isFrom = (path: string, from: string) => path === from || path.startsWith(`${from}/`);

/** `WorkspaceFileStore` over rows in memory. Nobody waits for the turn of a project here. */
export const workspaceFileStoreTest = ({ files, keys }: WorkspaceRows) => {
  const some = (id: ProjectId, isSo: (row: WorkspaceRow) => boolean) =>
    [...files.values()].filter((row) => row.projectId === id && isSo(row)).toSorted(byPath);
  const list = (id: ProjectId, isSo: (row: WorkspaceRow) => boolean) => Effect.sync(() => some(id, isSo).map(shown));
  const at = (id: ProjectId, path: string) => some(id, (row) => row.path === path)[0];
  const remove = (id: ProjectId, isSo: (row: WorkspaceRow) => boolean) =>
    Effect.sync(() => {
      for (const row of some(id, isSo)) {
        files.delete(row.id);
      }
    });

  return Layer.succeed(WorkspaceFileStore, {
    all: Effect.sync(() => [...files.values()].toSorted(byPath).map(kept)),
    hold: () => Effect.void,
    of: (id) => list(id, () => true),
    at: (id, paths) => list(id, ({ path }) => paths.includes(path)),
    in: (id, folder) => list(id, ({ path }) => PosixPath.parent(path) === folder),
    from: (id, from) => list(id, ({ path }) => isFrom(path, from)),
    takenBeside: (id, beside) =>
      Effect.sync(() => {
        const others = some(id, ({ path }) => path !== beside);
        return { count: others.length, size: others.reduce((sum, { size }) => sum + size, 0) };
      }),
    content: (id, path) =>
      Effect.sync(() => {
        const row = at(id, path);
        return row === undefined ? undefined : { id: row.id, content: row.content };
      }),
    put: (projectId, file) =>
      Effect.flatMap(Clock.currentTimeMillis, (modifiedAt) => {
        const { id, content, mode, size, kind, target } = file;
        if ((kind === "file") !== (content !== null) || (kind === "symlink") !== (target !== null)) {
          return refusedByOthers;
        }
        const before = at(projectId, file.path);
        if (before !== undefined) {
          files.delete(before.id);
        }
        files.set(id, { ...file, ...before, id, content, mode, size, projectId, modifiedAt });
        return Effect.void;
      }),
    move: (id, path) =>
      Effect.suspend(() => {
        const row = files.get(id);
        const there = row === undefined ? undefined : at(row.projectId, path);
        if (there !== undefined && there.id !== id) {
          return refusedAsSecond;
        }
        if (row !== undefined) {
          files.set(id, { ...row, path });
        }
        return Effect.void;
      }),
    change: (id, path, { mode, modifiedAt }) =>
      Effect.sync(() => {
        const row = at(id, path);
        if (row !== undefined) {
          files.set(row.id, { ...row, mode: mode ?? row.mode, modifiedAt: modifiedAt ?? row.modifiedAt });
        }
      }),
    remove: (id, from) => remove(id, ({ path }) => isFrom(path, from)),
    removeAll: (id) => remove(id, () => true),
    key: (id) => Effect.sync(() => keys.get(id)),
    addKey: (id, sealed) =>
      Effect.sync(() => {
        if (!keys.has(id)) {
          keys.set(id, Uint8Array.from(sealed));
        }
      }),
  });
};
