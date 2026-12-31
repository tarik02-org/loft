import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";

import { made } from "@loft/domain/newId";
import { NotFound, Rejected } from "@loft/domain/error";
import type { SentAgain } from "@loft/domain/sentAgain";
import { NewPlace } from "@loft/domain/Project";
import { ThreadId } from "@loft/domain/Thread";
import { ZoneId } from "@loft/domain/Zone";
import { DreamPlan, Dreams, DreamWork } from "./Dream.ts";
import {
  ApplyMemories,
  Memory,
  MemoryBatch,
  MemoryBatchId,
  MemoryBatchLine,
  MemoryGone,
  MemoryId,
  MemoryLine,
  RememberedFrom,
} from "./Memory.ts";

/** A repository that threads of a zone have worked in. */
const KnownRepository = Schema.Struct({ zoneId: ZoneId, repository: Schema.String });
export type KnownRepository = typeof KnownRepository.Type;

/** What the person does with memories. Agents have tools for it, and see only those of their place. */
export class MemoryRpcs extends RpcGroup.make(
  /** Those with all the words in their name, description or text; all of them without any. */
  Rpc.make("list", { payload: { words: Schema.String }, success: Schema.Array(MemoryLine) }),
  Rpc.make("get", { payload: { memoryId: MemoryId }, success: Memory, error: MemoryGone }),
  Rpc.make("apply", {
    payload: { ...made, ...ApplyMemories.fields },
    success: MemoryBatch,
    error: Schema.Union([MemoryGone, Rejected]),
  }),
  /** A pinned one comes first in what agents are told. It is no change of the memory. */
  Rpc.make("pin", { payload: { memoryId: MemoryId, isPinned: Schema.Boolean }, error: MemoryGone }),
  /** The latest batches, the newest first. */
  Rpc.make("history", { success: Schema.Array(MemoryBatchLine) }),
  Rpc.make("batch", { payload: { batchId: MemoryBatchId }, success: MemoryBatch, error: MemoryGone }),
  /** Takes a batch back, if nothing of it was changed since. */
  Rpc.make("undo", {
    payload: { ...made, batchId: MemoryBatchId },
    success: MemoryBatch,
    error: Schema.Union([MemoryGone, Rejected]),
  }),
  /** What was remembered from messages that a thread shows, or shows in another version. */
  Rpc.make("ofThread", { payload: { threadId: ThreadId }, success: Schema.Array(RememberedFrom) }),
  Rpc.make("repositories", { success: Schema.Array(KnownRepository) }),
  /** How Dream does in all places. */
  Rpc.make("dreams", { success: Dreams }),
  /** In how many places it would begin now. */
  Rpc.make("dreamable", { success: Schema.Int }),
  /** Begins it in all of these, a few at a time, and answers how many they are. */
  Rpc.make("dreamEverywhere", { payload: { work: Schema.NullOr(DreamWork) }, success: Schema.Int }),
  /** Begins it in one place, in a thread of its own. */
  Rpc.make("dreamAt", {
    payload: { ...made, place: NewPlace, work: Schema.NullOr(DreamWork) },
    success: ThreadId,
    error: Schema.Union([NotFound, Rejected]),
  }),
  /** Has it begin by itself, or not any more. */
  Rpc.make("planDreams", { payload: { plan: Schema.NullOr(DreamPlan) } }),
) {}

/** What it means to send one a second time. */
export const SENT_AGAIN = {
  list: "read",
  get: "read",
  apply: "once",
  pin: "same",
  history: "read",
  batch: "read",
  undo: "once",
  ofThread: "read",
  repositories: "read",
  dreams: "read",
  dreamable: "read",
  // Those that wait or are at it are asked for no second time.
  dreamEverywhere: "same",
  dreamAt: "once",
  planDreams: "same",
} as const satisfies Record<string, SentAgain>;
