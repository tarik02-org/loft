import type { Environment, EnvironmentId, EnvironmentUnavailable } from "@loft/domain/Environment";
import type { NotFound } from "@loft/domain/error";
import type { ProjectId } from "@loft/domain/Project";
import type {
  AddFolder,
  FolderId,
  FolderProblem,
  KnownFolder,
  LookedInFolder,
  ProjectFolder,
} from "@loft/domain/ProjectFolder";
import type { ThreadId } from "@loft/domain/Thread";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

import type { Trace } from "../repositories/Repositories.ts";
import type { Work } from "./work.ts";

/** Where commands begin if nobody says otherwise. */
export interface Begin {
  readonly path: string;
  /** Whether the project has said so, and not only its environment. */
  readonly isOfProject: boolean;
}

/** A folder that was looked at, to be one of a project. */
export interface SeenFolder extends Pick<ProjectFolder, "environmentId" | "path" | "isRepository" | "remote"> {
  /** Of one in a sandbox that no archive takes: the folders that it does take. */
  readonly keptInstead?: ReadonlyArray<string>;
}

/** With `keptInstead` only as it becomes one of the project. */
export type AddedFolder = ProjectFolder & Pick<SeenFolder, "keptInstead">;

/** What an agent names for its work, once it was looked at. */
export interface WantedFolder {
  /** Its full path; of a checkout, the top. */
  readonly path: string;
  readonly home: string;
  readonly isThere: boolean;
}

export interface OfThread {
  readonly id: ThreadId;
  readonly projectId: ProjectId;
}

/**
 * The folders that projects work in: `docs/internals/projects.md`. None comes by itself, but the first that is worked
 * in.
 */
export class Folders extends Context.Service<
  Folders,
  {
    /** Those in environments that are attached, in the order they were added. */
    readonly list: (id: ProjectId) => Effect.Effect<ReadonlyArray<ProjectFolder>>;
    /** One that a person took away is only added again by a person. */
    readonly add: (
      id: ProjectId,
      wanted: AddFolder,
      by: "person" | "agent",
    ) => Effect.Effect<AddedFolder, NotFound | FolderProblem | EnvironmentUnavailable>;
    /**
     * The folder that a path names: of a checkout, its top. One that another project works in is known also while its
     * environment cannot be asked.
     */
    readonly look: (
      wanted: Pick<AddFolder, "environmentId" | "path">,
    ) => Effect.Effect<SeenFolder, NotFound | FolderProblem | EnvironmentUnavailable>;
    /**
     * What `add` would come to for an agent, also where the project does not have the environment yet. It fails for a
     * folder that agents do not add.
     */
    readonly wanted: (
      id: ProjectId,
      wanted: Pick<AddFolder, "environmentId" | "path">,
    ) => Effect.Effect<WantedFolder, NotFound | FolderProblem | EnvironmentUnavailable>;
    /** Has a new project begin in these. Those in environments that it does not have are left out. */
    readonly beginIn: (
      id: ProjectId,
      folders: ReadonlyArray<SeenFolder>,
      by: "person" | "agent",
    ) => Effect.Effect<void>;
    /** Those of an environment that projects work in, the ones used last first. */
    readonly known: (id: EnvironmentId) => Effect.Effect<ReadonlyArray<KnownFolder>, NotFound>;
    /** What is in a folder there, for who looks for one. */
    readonly lookIn: (
      id: EnvironmentId,
      path: string,
    ) => Effect.Effect<LookedInFolder, NotFound | EnvironmentUnavailable>;
    /** Makes one, with those above it that are missing. One that is there already is as good. */
    readonly make: (
      id: EnvironmentId,
      path: string,
    ) => Effect.Effect<void, NotFound | FolderProblem | EnvironmentUnavailable>;
    readonly setMain: (id: FolderId) => Effect.Effect<void, NotFound>;
    /** Only here: the files stay. An agent takes away what an agent has added, or what is not there any more. */
    readonly remove: (
      id: FolderId,
      by: "person" | "agent",
    ) => Effect.Effect<void, FolderProblem | EnvironmentUnavailable>;
    /** Nothing is the home folder. */
    readonly begin: (id: ProjectId, environment: Environment) => Effect.Effect<Begin | undefined>;
    /**
     * Where those of a thread's agent begin, and what its relative paths are from. It stays as the agent knows it: what
     * a person changes meanwhile counts from the next message on, with which the agent is told.
     */
    readonly beginOf: (thread: OfThread, environment: Environment) => Effect.Effect<Begin | undefined>;
    /** The same as it is by now, for an agent that has just changed it itself. */
    readonly beginAnew: (thread: OfThread, environment: Environment) => Effect.Effect<Begin | undefined>;
    /** What `told` says, for the agent of a thread, which begins as it says from then on. */
    readonly tell: (thread: OfThread) => Effect.Effect<string | undefined>;
    /** Has the paths of a trace begin where the agent meant them. */
    readonly placed: (thread: OfThread, trace: Trace) => Effect.Effect<Trace>;
    /** What agents are told of them; nothing while no environment is attached. */
    readonly told: (id: ProjectId) => Effect.Effect<string | undefined>;
    /**
     * What an agent is to be told as it has worked somewhere, once for each folder in a thread: that this is outside of
     * the project's folders. The first checkout that it changes becomes one, where the project has none.
     */
    readonly afterWork: (thread: OfThread, work: Work) => Effect.Effect<ReadonlyArray<string>>;
  }
>()("@loft/server/folders/Folders") {}
