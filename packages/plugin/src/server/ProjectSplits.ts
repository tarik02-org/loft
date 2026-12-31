import type { ProjectId } from "@loft/domain/Project";
import type { ThreadId } from "@loft/domain/Thread";
import type * as Effect from "effect/Effect";

import { Opening } from "../Opening.ts";

/** A thread that has just become a project of its own, inside the one that it was in. */
export interface Split {
  readonly from: ProjectId;
  /** It has the files, folders and equipment of the other one by then. */
  readonly to: ProjectId;
  /** The thread with its subagents. They are in the new project by then. */
  readonly threadIds: ReadonlyArray<ThreadId>;
}

/**
 * What a plugin does with what it keeps for a project, as one of its threads becomes a project of its own: it hands over
 * what belongs to the thread, and copies what both go on with. It is told in the transaction that does the rest, so it
 * talks to nothing but the database: all of it is done, or nothing, and a defect keeps the whole from being done.
 */
export type FollowsSplit = (split: Split) => Effect.Effect<void>;

export class ProjectSplits extends Opening<ProjectSplits, FollowsSplit>()("@loft/plugin/server/ProjectSplits") {}
