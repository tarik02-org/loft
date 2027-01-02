import type { Environment, EnvironmentUnavailable } from "@loft/domain/Environment";
import type { ProjectId } from "@loft/domain/Project";
import type { FolderId, ProjectFolder } from "@loft/domain/ProjectFolder";
import type { RepositoryProblem } from "@loft/domain/Repository";
import type { ThreadId } from "@loft/domain/Thread";
import type { NotFound } from "@loft/domain/error";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

/** Git, so that nothing of the repository's own settings runs a program just because somebody looks. */
export const SAFE_GIT = [
  "git",
  "--no-optional-locks",
  "--literal-pathspecs",
  "-c",
  "core.fsmonitor=false",
  "-c",
  "core.quotePath=false",
] as const;

/** What there is of a checkout in a sandbox alone, and would be lost with that. */
export interface LeftThere {
  /** Whether files are not committed as they are. */
  readonly hasChanges: boolean;
  /** The last ones of the commits that no remote has, as far as the checkout knows. */
  readonly commits: ReadonlyArray<string>;
}

/** A checkout of a project in a sandbox, which is archived and deleted in the end. */
export interface SandboxCheckout {
  readonly projectId: ProjectId;
  /** Its top folder. */
  readonly path: string;
  /** What the sandbox is called. */
  readonly environment: string;
  /** Nothing if nobody could look or there has been activity since the last check. */
  readonly left: LeftThere | undefined;
}

export interface Printed {
  /** It may be any: some programs say something with it. */
  readonly exitCode: number;
  readonly text: string;
  /** Whether `text` is only the beginning. */
  readonly isCut: boolean;
  /** What it said beside that. */
  readonly error: string;
}

/** The checkouts of git among the folders that projects work in, in their environments. */
export class Checkouts extends Context.Service<
  Checkouts,
  {
    /** Those in environments that are attached to the project. */
    readonly ofProject: (id: ProjectId) => Effect.Effect<ReadonlyArray<ProjectFolder>>;
    /** The folder that commands of a thread begin in, as its agent knows it. It may begin with `~`. */
    readonly beginOf: (
      thread: { readonly threadId: ThreadId; readonly projectId: ProjectId },
      environment: Environment,
    ) => Effect.Effect<string | undefined>;
    /**
     * Those of all projects in sandboxes, as they were last checked. Where a project has folders, only those in
     * them, and not where its agents have only been. It wakes nothing.
     */
    readonly inSandboxes: Effect.Effect<ReadonlyArray<SandboxCheckout>>;
    /** Runs a program at the top of one, to its end. It wakes nothing, and there is nobody to answer a question. */
    readonly run: (
      id: FolderId,
      argv: ReadonlyArray<string>,
      options?: {
        /** Of what it prints, in characters. */
        readonly maxSize?: number;
        /** What it reads; nothing without it. */
        readonly input?: string;
      },
    ) => Effect.Effect<Printed, NotFound | RepositoryProblem | EnvironmentUnavailable>;
  }
>()("@loft/plugin/server/Checkouts") {}
