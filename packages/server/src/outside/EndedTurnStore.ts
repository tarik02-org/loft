import type { Stored } from "@loft/database/Store";
import type { ProjectId } from "@loft/domain/Project";
import { BranchId, ThreadId } from "@loft/domain/Thread";
import * as Context from "effect/Context";
import * as Schema from "effect/Schema";

/** Where somebody has got to: the time and the key of the last thing that they were told, or looked at. */
export interface Place {
  /** In microseconds, as a text: they do not fit into a number that JavaScript has. */
  readonly at: string;
  readonly key: string;
}

export const EndedTurn = Schema.Struct({
  at: Schema.String,
  key: Schema.String,
  threadId: ThreadId,
  branchId: BranchId,
  /** Its first item. */
  first: Schema.Int,
  /** Where the next turn begins. */
  next: Schema.NullOr(Schema.Int),
  hasFailed: Schema.Boolean,
});
export type EndedTurn = typeof EndedTurn.Type;

export interface TurnsOf {
  /** All threads of these, but not subagents. */
  readonly projectIds: ReadonlyArray<ProjectId>;
  /** Only this one of them, which may be a subagent. */
  readonly threadId?: ThreadId | undefined;
  readonly onlyFailed: boolean;
}

/** The turns that threads have come to the end of, in the order of that, for whoever goes on from a place among them. */
export class EndedTurnStore extends Context.Service<
  EndedTurnStore,
  {
    /** The time by which their ends are told. */
    readonly now: Stored<string>;
    /**
     * Those after a place, in whichever version of a thread. What has ended within the last `lag` milliseconds is left for
     * later: another one may still come before it.
     */
    readonly after: (of: TurnsOf, place: Place, most: number, lag: number) => Stored<ReadonlyArray<EndedTurn>>;
  }
>()("@loft/server/outside/EndedTurnStore") {}
