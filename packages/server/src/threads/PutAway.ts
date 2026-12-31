import type { ProjectId } from "@loft/domain/Project";
import type { PutAwayBy, ThreadId } from "@loft/domain/Thread";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Stream from "effect/Stream";

/**
 * Says which threads are left in peace, as a person has settled them or their project: what happens outside does not
 * wake them, nobody is asked for it, and what is planned waits. All of that goes on once they are back.
 *
 * What a thread hears of keeps it open, and its project. So one that settles by itself has nothing that would rest: such a
 * thread is not named here, and that something rests never has a thread or a project settle or come back.
 */
export class PutAway extends Context.Service<
  PutAway,
  {
    /** Those of these that are put away now. One whose agent works is not, wherever it is. */
    readonly among: (ids: ReadonlyArray<ThreadId>) => Effect.Effect<ReadonlyMap<ThreadId, PutAwayBy>>;
    /** Those of these projects that are settled now. */
    readonly settled: (ids: ReadonlyArray<ProjectId>) => Effect.Effect<ReadonlySet<ProjectId>>;
    /** Whenever a thread may have been put away, or be back. What another server did may be missed. */
    readonly changes: Stream.Stream<void>;
  }
>()("@loft/server/threads/PutAway") {}
