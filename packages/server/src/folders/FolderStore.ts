import type { Stored } from "@loft/database/Store";
import type { EnvironmentId } from "@loft/domain/Environment";
import { ProjectId } from "@loft/domain/Project";
import { ProjectFolder } from "@loft/domain/ProjectFolder";
import type { FolderId } from "@loft/domain/ProjectFolder";
import * as Context from "effect/Context";
import * as Schema from "effect/Schema";

import type { SeenFolder } from "./Folders.ts";

export const StoredFolder = Schema.Struct({
  ...ProjectFolder.fields,
  projectId: ProjectId,
  /** Taken away by a person, so that no agent adds it again. */
  isHidden: Schema.Boolean,
  isByAgent: Schema.Boolean,
});
export type StoredFolder = typeof StoredFolder.Type;

/** The table `project_folders`: `docs/internals/projects.md`. Lists are in the order in which folders were added. */
export class FolderStore extends Context.Service<
  FolderStore,
  {
    /** With those that are hidden. */
    readonly all: Stored<ReadonlyArray<StoredFolder>>;
    /** What a project shows: those in environments that are attached, without hidden ones. */
    readonly shown: (id: ProjectId) => Stored<ReadonlyArray<ProjectFolder>>;
    /** Of all projects in one environment, without hidden ones. */
    readonly at: (id: EnvironmentId) => Stored<ReadonlyArray<StoredFolder>>;
    /** Of one project in one environment, with those that are hidden. */
    readonly ofProjectAt: (id: ProjectId, environmentId: EnvironmentId) => Stored<ReadonlyArray<StoredFolder>>;
    /** Also a hidden one. */
    readonly get: (id: FolderId) => Stored<StoredFolder | undefined>;
    /**
     * Whoever changes folders of a project does so in turn: nobody else does until the transaction ends. Answers whether
     * the project is there.
     */
    readonly turn: (id: ProjectId) => Stored<boolean>;
    /**
     * Adds one, or shows it again as it is now. What a person has added stays theirs, and becomes theirs once they add
     * it too.
     */
    readonly put: (id: ProjectId, folder: SeenFolder, by: "person" | "agent") => Stored<FolderId>;
    /** Has it be the main one there, and no other. Answers whether it is one that is not hidden: if not, nothing changes. */
    readonly setMain: (id: FolderId) => Stored<boolean>;
    readonly hide: (id: FolderId) => Stored<void>;
    /** As if it had never been there. */
    readonly remove: (id: FolderId) => Stored<void>;
  }
>()("@loft/server/folders/FolderStore") {}
