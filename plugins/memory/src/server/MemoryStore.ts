import * as Domain from "../Memory.ts";
import { ThreadId } from "@loft/domain/Thread";
import type { ProjectId } from "@loft/domain/Project";
import type { KeptInZone } from "@loft/plugin/server/Belongings";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlError from "effect/sql/SqlError";

import type { MemoryCall, Reach } from "./Memories.ts";

/** Which memories: with one of these IDs or names, or all, and of them those that are in reach. */
export interface Which {
  readonly ids?: ReadonlyArray<string>;
  readonly names?: ReadonlyArray<string>;
  readonly reach?: Reach | undefined;
}

export interface NewBatch {
  readonly id: Domain.MemoryBatchId;
  readonly message: string;
  readonly steps: ReadonlyArray<Domain.MemoryStep>;
  /** The call of an agent; without one, the person made it. */
  readonly by: MemoryCall | undefined;
  /** The batch that this one takes back. */
  readonly undoes: Domain.MemoryBatchId | null;
}

export const PlacedMemory = Schema.Struct({
  memoryId: Domain.MemoryId,
  name: Schema.String,
  threadId: ThreadId,
  position: Schema.Int,
});
export type PlacedMemory = typeof PlacedMemory.Type;

export const CalledMemory = Schema.Struct({
  id: Domain.MemoryId,
  name: Schema.String,
  version: Schema.Int,
  scope: Domain.MemoryScope,
});
export type CalledMemory = typeof CalledMemory.Type;

/**
 * The tables `memories`, `memory_batches` and `memory_steps`. What the database says as it fails may
 * quote memories, so whoever asks does it `quietly`.
 */
export class MemoryStore extends Context.Service<
  MemoryStore,
  {
    readonly all: Effect.Effect<
      {
        readonly memories: ReadonlyArray<Domain.Memory>;
        readonly batches: ReadonlyArray<Domain.MemoryBatch>;
      },
      SqlError.SqlError
    >;
    /** Pinned ones first, then those that were used last. Without broken ones, as each run of an agent reads these. */
    readonly find: (which: Which) => Effect.Effect<ReadonlyArray<Domain.Memory>, SqlError.SqlError>;
    /** The same with all, for what is asked for by itself, or decided by: one that is broken is not one that is gone. */
    readonly read: (which: Which) => Effect.Effect<ReadonlyArray<Domain.Memory>, SqlError.SqlError>;
    /** Those with one of these names, also broken ones, as far as a name is taken by them. */
    readonly called: (names: ReadonlyArray<string>) => Effect.Effect<ReadonlyArray<CalledMemory>, SqlError.SqlError>;
    /** As `read`, and nobody else changes them until the transaction ends. */
    readonly locked: (which: Which) => Effect.Effect<ReadonlyArray<Domain.Memory>, SqlError.SqlError>;
    readonly noteRead: (ids: ReadonlyArray<Domain.MemoryId>) => Effect.Effect<void, SqlError.SqlError>;
    /** Answers whether it is there. */
    readonly pin: (id: Domain.MemoryId, isPinned: boolean) => Effect.Effect<boolean, SqlError.SqlError>;

    /** Does the steps, and keeps them. Batches that are too old go. */
    readonly write: (batch: NewBatch) => Effect.Effect<void, SqlError.SqlError>;
    readonly batch: (id: Domain.MemoryBatchId) => Effect.Effect<Domain.MemoryBatch | undefined, SqlError.SqlError>;
    /** The one that a call made. */
    readonly batchOf: (call: MemoryCall) => Effect.Effect<Domain.MemoryBatch | undefined, SqlError.SqlError>;
    /** The newest ones first, without what memories say. */
    readonly history: (most: number) => Effect.Effect<ReadonlyArray<Domain.MemoryBatchLine>, SqlError.SqlError>;
    /** Which batch this one took back, if it did. Nobody else takes this one back until the transaction ends. */
    readonly lockBatch: (id: Domain.MemoryBatchId) => Effect.Effect<Domain.MemoryBatchId | null, SqlError.SqlError>;
    readonly setUndone: (id: Domain.MemoryBatchId, isUndone: boolean) => Effect.Effect<void, SqlError.SqlError>;

    /** How many are of these projects, in each zone. */
    readonly ofProjects: (ids: ReadonlyArray<ProjectId>) => Effect.Effect<ReadonlyArray<KeptInZone>, SqlError.SqlError>;

    /** Those with a place that a reason for them is from, once for each. */
    readonly placed: Effect.Effect<ReadonlyArray<PlacedMemory>, SqlError.SqlError>;
  }
>()("@loft/plugin-memory/server/MemoryStore") {}
