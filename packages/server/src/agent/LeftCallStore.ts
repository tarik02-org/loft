import type { CallId } from "@loft/domain/CallId";
import * as Thread from "@loft/domain/Thread";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlError from "effect/sql/SqlError";
import * as Struct from "effect/Struct";

import { MissedOutcome } from "../threads/MissedStore.ts";
import type { Telling } from "./silenceTold.ts";

/** A call that an agent went on without. */
export const StoredLeftCall = Schema.Struct({
  ...MissedOutcome.fields,
  threadId: Thread.ThreadId,
  input: Schema.fromJsonString(Schema.Unknown),
});
export type StoredLeftCall = typeof StoredLeftCall.Type;

/** One without what it came to, which may be long. */
export const LeftCallInThread = Schema.Struct({
  ...Struct.pick(StoredLeftCall.fields, ["callId", "n", "tool", "input"]),
  isOver: Schema.Boolean,
  needsPerson: Schema.Boolean,
  isMuted: Schema.Boolean,
});
export type LeftCallInThread = typeof LeftCallInThread.Type;

type Key = Pick<StoredLeftCall, "threadId" | "callId">;

/** The table `left_calls`. */
export class LeftCallStore extends Context.Service<
  LeftCallStore,
  {
    readonly all: Effect.Effect<ReadonlyArray<StoredLeftCall>, SqlError.SqlError>;
    readonly ofThread: (id: Thread.ThreadId) => Effect.Effect<ReadonlyArray<LeftCallInThread>, SqlError.SqlError>;
    /** Those that still run, of all threads. */
    readonly running: Effect.Effect<ReadonlyArray<Key>, SqlError.SqlError>;
    /** Answers with its number, the next one of its thread. Within a transaction, which has the others wait for it. */
    readonly add: (
      call: Pick<StoredLeftCall, "threadId" | "callId" | "tool" | "input">,
    ) => Effect.Effect<number, SqlError.SqlError>;
    /**
     * Keeps that the agent is told of a silence, and answers what it is to be told: `silent` is the call itself, or one that
     * it made. Nothing once the call has ended: what it comes to is not written before the transaction ends.
     */
    readonly tellSilent: (
      call: Key & { readonly silent: CallId; readonly since: number; readonly now: number },
    ) => Effect.Effect<Telling, SqlError.SqlError>;
    /** Keeps whether it waits for what a person types, for all who see its thread. */
    readonly setNeedsPerson: (call: Key & { readonly needsPerson: boolean }) => Effect.Effect<void, SqlError.SqlError>;
    /** Keeps that its agent is told of no silence of it any more. */
    readonly mute: (call: Key) => Effect.Effect<void, SqlError.SqlError>;
    /** Keeps what it came to. Only the first time, which it answers. */
    readonly end: (
      call: Key & { readonly outcome: Thread.OutcomeItem; readonly endedBy: CallId | null },
    ) => Effect.Effect<boolean, SqlError.SqlError>;
  }
>()("@loft/server/agent/LeftCallStore") {}
