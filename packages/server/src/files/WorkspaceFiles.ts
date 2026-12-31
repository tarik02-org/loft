import type * as Project from "@loft/domain/Project";
import type { FileProblem, WorkspaceFile } from "@loft/domain/WorkspaceFile";
import type * as ByteSource from "@loft/utils/ByteSource";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

export interface WorkspaceEntry extends WorkspaceFile {
  readonly mode: number;
  /** Where a symbolic link points, as it was written. */
  readonly target: string | null;
}

export interface WriteOptions {
  /** `append` adds to what is there, whoever else writes at the same time; `create` fails when something is there. */
  readonly how?: "replace" | "append" | "create";
  readonly mode?: number;
}

/**
 * The files each project has on the server, without any environment. Paths are absolute. What is read and written follows
 * symbolic links; changes to one project's files happen one after another.
 */
export class WorkspaceFiles extends Context.Service<
  WorkspaceFiles,
  {
    /** All of them, by path. */
    readonly all: (id: Project.ProjectId) => Effect.Effect<ReadonlyArray<WorkspaceEntry>>;
    /** What a path names, with the path it really has. */
    readonly stat: (
      id: Project.ProjectId,
      path: string,
      options?: { readonly follow: boolean },
    ) => Effect.Effect<WorkspaceEntry, FileProblem>;
    readonly list: (id: Project.ProjectId, path: string) => Effect.Effect<ReadonlyArray<WorkspaceEntry>, FileProblem>;
    /** To read it a piece at a time. */
    readonly open: (
      id: Project.ProjectId,
      path: string,
    ) => Effect.Effect<ByteSource.ByteSource<FileProblem>, FileProblem>;
    /** All of it, if it is not larger than `MAX_READ_SIZE`. */
    readonly read: (id: Project.ProjectId, path: string) => Effect.Effect<Uint8Array, FileProblem>;
    readonly write: (
      id: Project.ProjectId,
      path: string,
      bytes: Uint8Array,
      options?: WriteOptions,
    ) => Effect.Effect<void, FileProblem>;
    /** With `parents` it creates those too, and does not mind one that is there. */
    readonly makeFolder: (
      id: Project.ProjectId,
      path: string,
      options: { readonly parents: boolean; readonly mode?: number },
    ) => Effect.Effect<void, FileProblem>;
    readonly remove: (
      id: Project.ProjectId,
      path: string,
      options: { readonly recursive: boolean; readonly force: boolean },
    ) => Effect.Effect<void, FileProblem>;
    readonly move: (id: Project.ProjectId, from: string, to: string) => Effect.Effect<void, FileProblem>;
    /** All that somebody has put into one, for another that has nothing yet. Its attachments are not among them. */
    readonly copyAll: (from: Project.ProjectId, to: Project.ProjectId) => Effect.Effect<void>;
    readonly link: (id: Project.ProjectId, target: string, path: string) => Effect.Effect<void, FileProblem>;
    readonly change: (
      id: Project.ProjectId,
      path: string,
      to: { readonly mode?: number; readonly modifiedAt?: number },
    ) => Effect.Effect<void, FileProblem>;
  }
>()("@loft/server/files/WorkspaceFiles") {}
