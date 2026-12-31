import type { Stored } from "@loft/database/Store";
import { ProjectId } from "@loft/domain/Project";
import { WorkspaceFile } from "@loft/domain/WorkspaceFile";
import * as Context from "effect/Context";
import * as Schema from "effect/Schema";

/** What a project has at a path, without what is in it. */
export const FileAt = Schema.Struct({
  ...WorkspaceFile.fields,
  id: Schema.String,
  mode: Schema.Int,
  /** Where a symbolic link points, as it was written. */
  target: Schema.NullOr(Schema.String),
});
export type FileAt = typeof FileAt.Type;

export const KeptFile = Schema.Struct({ ...FileAt.fields, projectId: ProjectId });
export type KeptFile = typeof KeptFile.Type;

/**
 * The table `workspace_files`: a row for each path that somebody made, with the content of a file in it, sealed, and in
 * `workspace_keys` the key of each project, sealed itself. It
 * knows nothing of links, limits, or paths that are there by themselves. A path that cannot be read is a defect: taken
 * for a free one, it would be written over.
 */
export class WorkspaceFileStore extends Context.Service<
  WorkspaceFileStore,
  {
    /** Every row, of all projects. */
    readonly all: Stored<ReadonlyArray<KeptFile>>;
    /** Until the transaction ends, nobody else gets past this for the same project. */
    readonly hold: (id: ProjectId) => Stored<void>;
    /** By path, as all lists here. */
    readonly of: (id: ProjectId) => Stored<ReadonlyArray<FileAt>>;
    readonly at: (id: ProjectId, paths: ReadonlyArray<string>) => Stored<ReadonlyArray<FileAt>>;
    /** What is right in a folder. */
    readonly in: (id: ProjectId, folder: string) => Stored<ReadonlyArray<FileAt>>;
    /** What is at a path, and all below it. */
    readonly from: (id: ProjectId, path: string) => Stored<ReadonlyArray<FileAt>>;
    /** How many there are and how much they take, but for the one at a path. */
    readonly takenBeside: (id: ProjectId, path: string) => Stored<{ readonly count: number; readonly size: number }>;
    /** Sealed for the ID; null for what is no file. */
    readonly content: (
      id: ProjectId,
      path: string,
    ) => Stored<{ readonly id: string; readonly content: Uint8Array | null } | undefined>;
    /** In place of what is at the path. */
    readonly put: (
      id: ProjectId,
      file: Omit<FileAt, "modifiedAt"> & { readonly content: Uint8Array | null },
    ) => Stored<void>;
    readonly move: (file: string, path: string) => Stored<void>;
    readonly change: (
      id: ProjectId,
      path: string,
      to: { readonly mode?: number; readonly modifiedAt?: number },
    ) => Stored<void>;
    /** What is at a path, and all below it. */
    readonly remove: (id: ProjectId, path: string) => Stored<void>;
    readonly removeAll: (id: ProjectId) => Stored<void>;
    readonly key: (id: ProjectId) => Stored<Uint8Array | undefined>;
    /** The first one is the one: nothing changes if there is one already. */
    readonly addKey: (id: ProjectId, sealed: Uint8Array) => Stored<void>;
  }
>()("@loft/server/files/WorkspaceFileStore") {}
