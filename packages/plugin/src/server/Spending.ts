import type { UsageByModel } from "@loft/domain/Engine";
import type { ProjectId } from "@loft/domain/Project";
import type { ThreadId } from "@loft/domain/Thread";
import type * as Effect from "effect/Effect";
import type * as Statement from "effect/sql/Statement";

import { Opening } from "../Opening.ts";

/** What models have just been given and gave, with what that cost. */
export interface JustUsed {
  /** None for what was asked beside all threads. */
  readonly threadId: ThreadId | null;
  /** None where it is for no project. */
  readonly projectId: ProjectId | null;
  readonly models: UsageByModel;
}

/**
 * What a plugin does with what agents spend. It is told in the transaction that writes the same down, so it talks to
 * nothing but the database: both are written, or neither, and a defect keeps the other out too.
 */
export interface FollowsSpending {
  /** Each use is told once, whoever forks the thread later. */
  readonly used: (used: JustUsed) => Effect.Effect<void>;
  /** These projects are deleted, and what they have spent is of the one that they were inside of, if there is one. */
  readonly passedOn: (from: ReadonlyArray<ProjectId>, to: ProjectId | null) => Effect.Effect<void>;
}

export class Spending extends Opening<
  Spending,
  FollowsSpending,
  {
    /**
     * What the threads that there are have used, for what a plugin was not told of while it was off: a table with
     * `thread_id`, `project_id`, `at` and `used`, which is a `UsageByModel`. It has a row for each turn, whose `at` is null
     * while it runs, and one for what was asked beside the thread.
     */
    readonly ofThreads: Statement.Fragment;
  }
>()("@loft/plugin/server/Spending") {}
