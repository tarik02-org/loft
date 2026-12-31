import type { ExecutionEnv } from "@earendil-works/pi-durable/env";
import type * as Environment from "@loft/domain/Environment";
import type { FileEntry } from "@loft/domain/FilePlace";
import type * as ByteSource from "@loft/utils/ByteSource";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";

/** The environment answered that the file cannot be read or written. */
export class FileFailed extends Schema.TaggedError<FileFailed>()("FileFailed", { message: Schema.String }) {}

/** What a path names, as far as it can be copied. */
export interface FilesAt {
  readonly isFolder: boolean;
  /** By their paths in the folder; a path that names a file has that one, with an empty path. */
  readonly files: ReadonlyArray<{ readonly path: string; readonly size: number; readonly isExecutable: boolean }>;
  /** How many symbolic links are in the folder. They are not followed. */
  readonly links: number;
}

export interface FoundPaths {
  /** From the folder that is searched, the best first. */
  readonly paths: ReadonlyArray<string>;
  /** Whether all of the folder was looked through by now. */
  readonly isWhole: boolean;
}

/** Files of an environment, or of whatever else is worked with like one. */
export type FilesOfPlace = ExecutionEnv;

/** Files of environments. */
export class EnvironmentFiles extends Context.Service<
  EnvironmentFiles,
  {
    /** Its files; relative paths start at a folder, or at the user's home. */
    readonly open: (
      environment: Environment.Environment,
      folder?: string,
    ) => Effect.Effect<ExecutionEnv, Environment.EnvironmentUnavailable>;
    /**
     * To read it a piece at a time, until the scope closes. All pieces are of the file that was there at first. `path` is
     * its full one, as it was asked for: links in it are not followed.
     */
    readonly openFile: (
      environment: Environment.Environment,
      path: string,
      maxSize: number,
    ) => Effect.Effect<
      ByteSource.ByteSource<FileFailed> & { readonly path: string; readonly modifiedAt: number },
      Environment.EnvironmentUnavailable | FileFailed,
      Scope.Scope
    >;
    /**
     * Creates the folders it needs. A large one is written beside the one it replaces, which stays as it is until all of
     * it has come.
     */
    readonly writeFile: <E>(
      environment: Environment.Environment,
      path: string,
      file: ByteSource.ByteSource<E>,
    ) => Effect.Effect<void, E | Environment.EnvironmentUnavailable | FileFailed>;
    /** Fails once there are more files than that, before it looks at all of them. */
    readonly filesAt: (
      environment: Environment.Environment,
      path: string,
      most: number,
    ) => Effect.Effect<FilesAt, Environment.EnvironmentUnavailable | FileFailed>;
    /** What is directly in a folder, up to `most` of it. */
    readonly folder: (
      environment: Environment.Environment,
      path: string,
      most: number,
    ) => Effect.Effect<
      { readonly entries: ReadonlyArray<FileEntry>; readonly isCut: boolean },
      Environment.EnvironmentUnavailable | FileFailed
    >;
    /** What a path names; nothing when it is not there. */
    readonly entry: (
      environment: Environment.Environment,
      path: string,
    ) => Effect.Effect<FileEntry | undefined, Environment.EnvironmentUnavailable | FileFailed>;
    /**
     * Looks through a folder there until the scope closes, but for what git leaves out, and answers with the files that
     * fit a text by what it has seen.
     */
    readonly openSearch: (
      environment: Environment.Environment,
      path: string,
      /** The most files and folders to look at. */
      most: number,
    ) => Effect.Effect<
      (text: string, limit: number) => Effect.Effect<FoundPaths, FileFailed>,
      Environment.EnvironmentUnavailable | FileFailed,
      Scope.Scope
    >;
    /** Lets the environment's user run these files. Windows needs no such thing. */
    readonly makeExecutable: (
      environment: Environment.Environment,
      paths: ReadonlyArray<string>,
    ) => Effect.Effect<void, Environment.EnvironmentUnavailable | FileFailed>;
  }
>()("@loft/server/environments/EnvironmentFiles") {}
