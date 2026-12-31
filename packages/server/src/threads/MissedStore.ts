import { CallId } from "@loft/domain/CallId";
import type { Stored } from "@loft/database/Store";
import { ThreadId } from "@loft/domain/Thread";
import * as Context from "effect/Context";
import * as Schema from "effect/Schema";

import { LeftOutcome } from "./outcomes.ts";

/** The last task of a subagent that works. */
export const GivenTask = Schema.Struct({
  child: ThreadId,
  task: Schema.String,
  /** The call that gave it. */
  callId: CallId,
});
export type GivenTask = typeof GivenTask.Type;

/** The first answer to a task, which another branch was told. */
export const MissedReport = Schema.Struct({ task: Schema.String, callId: CallId, report: Schema.String });
export type MissedReport = typeof MissedReport.Type;

/** A call that its agent went on without. */
export const MissedOutcome = Schema.Struct({
  callId: CallId,
  /** The agent knows it by this. */
  n: Schema.Int,
  tool: Schema.String,
  /** None while it runs in the thread that this one was forked from. */
  outcome: Schema.NullOr(LeftOutcome),
  /** The agent's own call that ended it. */
  endedBy: Schema.NullOr(CallId),
});
export type MissedOutcome = typeof MissedOutcome.Type;

/**
 * What the branch that a thread shows says nothing of, as another one was told it: read from `threads`, `thread_inbox`,
 * `left_calls` and the history together. Nothing is written here.
 */
export class MissedStore extends Context.Service<
  MissedStore,
  {
    readonly working: (id: ThreadId) => Stored<ReadonlyArray<GivenTask>>;
    /** Of tasks to which this branch has no answer, and nor does one wait. */
    readonly reports: (id: ThreadId) => Stored<ReadonlyArray<MissedReport>>;
    /** Of calls that are over, or are another thread's, and of which no word waits. Without broken ones. */
    readonly outcomes: (id: ThreadId) => Stored<ReadonlyArray<MissedOutcome>>;
  }
>()("@loft/server/threads/MissedStore") {}
