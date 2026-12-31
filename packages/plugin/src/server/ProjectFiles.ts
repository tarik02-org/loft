import type { CallId } from "@loft/domain/CallId";
import type { EnvironmentUnavailable } from "@loft/domain/Environment";
import type { FileAddress, FileUnreadable } from "@loft/domain/FilePlace";
import type { ProjectId } from "@loft/domain/Project";
import type * as Tool from "@loft/engine/Tool";
import type * as ByteSource from "@loft/utils/ByteSource";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";

import type { Caller } from "./Caller.ts";

export interface FileStat {
  readonly size: number;
  /** In milliseconds since the epoch. */
  readonly modifiedAt: number;
}

/** A file as an agent names it in a call: `at` is an environment or `workspace`. */
export interface NamedFile {
  readonly at: string | undefined;
  readonly path: string;
}

type Unread = EnvironmentUnavailable | FileUnreadable;

/**
 * The files of a project: in its folders, in the home folders of its environments, and those that it keeps on the server.
 * Nothing else can be read, and nothing is woken for it.
 */
export class ProjectFiles extends Context.Service<
  ProjectFiles,
  {
    /**
     * The file that an agent names in a call, as it does for Loft's own tools. It is asked about as if the agent read it itself, and fails with what to tell the agent. Its environment is awake until the
     * scope closes.
     */
    readonly named: (
      file: NamedFile,
      callId: CallId,
    ) => Effect.Effect<FileAddress, Tool.ToolFailure, Caller | Scope.Scope>;
    /**
     * One that is taken elsewhere, wherever it is in that place, to read it until the scope closes. It is asked about as if
     * the agent read it itself.
     */
    readonly take: (
      file: NamedFile,
      callId: CallId,
    ) => Effect.Effect<ByteSource.ByteSource<Tool.ToolFailure>, Tool.ToolFailure, Caller | Scope.Scope>;
    /** Writes one from elsewhere there, with the folders that it needs. It is asked about as if the agent wrote it itself. */
    readonly put: (
      file: NamedFile,
      content: ByteSource.ByteSource<Tool.ToolFailure>,
      callId: CallId,
    ) => Effect.Effect<void, Tool.ToolFailure, Caller>;
    /** Nothing where there is no file. */
    readonly stat: (id: ProjectId, file: FileAddress) => Effect.Effect<FileStat | undefined, Unread>;
    /** All of it, if it has no more bytes than `most`. */
    readonly read: (id: ProjectId, file: FileAddress, most: number) => Effect.Effect<Uint8Array, Unread>;
  }
>()("@loft/plugin/server/ProjectFiles") {}
