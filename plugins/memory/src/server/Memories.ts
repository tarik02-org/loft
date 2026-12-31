import type { CallId } from "@loft/domain/CallId";
import type { Rejected } from "@loft/domain/error";
import type {
  ApplyMemories,
  Memory,
  MemoryBatch,
  MemoryBatchId,
  MemoryBatchLine,
  MemoryGone,
  MemoryId,
  MemoryLine,
  MemoryScope,
  MemoryStep,
  RememberedFrom,
} from "../Memory.ts";
import type * as Thread from "@loft/domain/Thread";
import type { ProjectId } from "@loft/domain/Project";
import type { Whereabouts } from "@loft/plugin/server/Projects";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

/** What applies where a thread is: it sees memories of these places and of no others. */
export interface Reach extends Whereabouts {
  /** Which of these places a program outside reaches that has a hand in what the agent does; all of them without one. */
  readonly isTold?: (scope: MemoryScope) => boolean;
}

/** The call of an agent. It makes its batch once, however often it runs. */
export interface MemoryCall {
  readonly threadId: Thread.ThreadId;
  readonly callId: CallId;
}

export interface MemoryAuthor extends MemoryCall {
  readonly reach: Reach;
}

/**
 * What agents remember between conversations. An agent names its `Reach`, and what is outside of it does not exist for
 * it. The person, who names none, sees and changes all.
 *
 * What memories say never gets into the log, also not with an error of the database.
 */
export class Memories extends Context.Service<
  Memories,
  {
    /** What applies in a project now. */
    readonly reachOf: (id: ProjectId) => Effect.Effect<Reach>;
    /** Those with all the words, or all: pinned ones first, then those that were used last. */
    readonly find: (words: string, reach?: Reach) => Effect.Effect<ReadonlyArray<MemoryLine>>;
    readonly get: (id: MemoryId) => Effect.Effect<Memory, MemoryGone>;
    /** For an agent, by IDs and names. It counts as reading them; what is not there is left out. */
    readonly read: (wanted: ReadonlyArray<string>, reach: Reach) => Effect.Effect<ReadonlyArray<Memory>>;
    /** What a batch would do now, or why it cannot be. */
    readonly foresee: (
      batch: ApplyMemories,
      reach: Reach,
    ) => Effect.Effect<ReadonlyArray<MemoryStep>, MemoryGone | Rejected>;
    /**
     * Makes all of the changes or none. A memory that was changed since it was read is not written over. Whoever lets
     * an agent do this has asked the person before, where they have to be asked. Each reason is kept with the place that
     * it is from.
     */
    readonly apply: (
      batch: ApplyMemories,
      by?: MemoryAuthor,
      newId?: string,
    ) => Effect.Effect<MemoryBatch, MemoryGone | Rejected>;
    /** What a call has made already. */
    readonly madeBy: (call: MemoryCall) => Effect.Effect<MemoryBatch | undefined>;
    readonly pin: (id: MemoryId, isPinned: boolean) => Effect.Effect<void, MemoryGone>;
    /** The newest first. Batches are kept for 90 days. */
    readonly history: Effect.Effect<ReadonlyArray<MemoryBatchLine>>;
    readonly batch: (id: MemoryBatchId) => Effect.Effect<MemoryBatch, MemoryGone>;
    /** Takes a batch back with another one, which can be taken back too. Refused if a memory is not as it left it. */
    readonly undo: (id: MemoryBatchId, newId?: string) => Effect.Effect<MemoryBatch, MemoryGone | Rejected>;
    /** What was remembered from messages that a thread shows in any version, also as a fork. */
    readonly ofThread: (id: Thread.ThreadId) => Effect.Effect<ReadonlyArray<RememberedFrom>>;
  }
>()("@loft/plugin-memory/server/Memories") {}
