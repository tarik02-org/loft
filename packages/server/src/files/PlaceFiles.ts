import type { Environment, EnvironmentUnavailable } from "@loft/domain/Environment";
import type { NotFound } from "@loft/domain/error";
import type {
  EditedText,
  FileAddress,
  FileEntry,
  FileMovedOn,
  FilePlace,
  FileUnreadable,
  Folder,
  FoundFiles,
  NamedFile,
} from "@loft/domain/FilePlace";
import type { ProjectId } from "@loft/domain/Project";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

import type { FileThere } from "./fileThere.ts";

type Unread = NotFound | FileUnreadable | EnvironmentUnavailable;

/**
 * Files that a project works on in environments, for a person to look at and to change: only in those that are attached to it, and
 * none is woken for it. Paths are from the place's folder and never lead out of it, unless a link there does.
 */
export class PlaceFiles extends Context.Service<
  PlaceFiles,
  {
    readonly folder: (id: ProjectId, place: FilePlace, path: string) => Effect.Effect<Folder, Unread>;
    /** Nothing when it is not there. */
    readonly stat: (id: ProjectId, place: FilePlace, path: string) => Effect.Effect<FileEntry | null, Unread>;
    readonly open: (id: ProjectId, place: FilePlace, path: string) => Effect.Effect<FileThere, Unread>;
    /** In place, so its mode, its owner and the links to it stay. */
    readonly save: (
      id: ProjectId,
      place: FilePlace,
      path: string,
      edited: EditedText,
    ) => Effect.Effect<void, Unread | FileMovedOn>;
    /**
     * The file that somebody has named: from the folder they were in, from one of the folders or from the home folder,
     * and else the only one that is called so. Nothing if there is none. One that is told by its full path in a
     * folder is answered also while its environment cannot be asked.
     */
    readonly named: (id: ProjectId, file: NamedFile) => Effect.Effect<FileAddress | null, NotFound>;
    /** A file by its path in an environment, there or not; nothing for one that is in none of the places there. */
    readonly addressOf: (
      id: ProjectId,
      environment: Environment,
      path: string,
    ) => Effect.Effect<FileAddress | undefined, EnvironmentUnavailable>;
    readonly find: (id: ProjectId, place: FilePlace, query: string) => Effect.Effect<FoundFiles, Unread>;
  }
>()("@loft/server/files/PlaceFiles") {}
