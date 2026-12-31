import { EngineSessionId } from "@loft/domain/Engine";
import type { Stored } from "@loft/database/Store";
import { MESSAGE_KINDS } from "@loft/domain/Thread";
import type { BranchId, ThreadId } from "@loft/domain/Thread";
import { ProjectId } from "@loft/domain/Project";
import { ContextPart, PartSource } from "@loft/domain/ThreadContext";
import type { PartPlace } from "@loft/domain/ThreadContext";
import * as Context from "effect/Context";
import * as Schema from "effect/Schema";

import type { Inherited, News, Tools } from "./Contexts.ts";
import type { LeftOut, Part } from "./part.ts";

const { state: _state, ...ofPart } = ContextPart.fields;
export const StoredPart = Schema.Struct({
  ...ofPart,
  sessionId: EngineSessionId,
  isDeferred: Schema.Boolean,
  /** The last position of the thread when it was told. */
  position: Schema.Int,
});
export type StoredPart = typeof StoredPart.Type;

export const KnownPart = Schema.Struct({
  id: Schema.String,
  source: PartSource,
  title: Schema.String,
  /** None for one that was summed up, or that has told nothing yet. */
  bytes: Schema.NullOr(Schema.Uint8Array),
  isSummedUp: Schema.Boolean,
  /** Of one that tells what has changed. */
  known: Schema.NullOr(Schema.Json),
});
export type KnownPart = typeof KnownPart.Type;

/** Where what an agent knows begins anew, or something is told with it. */
export const MarkKind = Schema.Literals([...MESSAGE_KINDS, "Handover", "Compaction"]);
export const Mark = Schema.Struct({
  kind: MarkKind,
  position: Schema.Int,
  /** Of a summary: from where on the agent has all as it was. */
  keepsFrom: Schema.NullOr(Schema.Int),
});
/** A message, a handover or a summary: where what an agent knows begins anew, or something is told with it. */
export type Mark = typeof Mark.Type;

export const MessageAt = Schema.Struct({
  projectId: ProjectId,
  /** The position of the message before; 0 without one. */
  before: Schema.Int,
  /** What it was sent as; none for what is no message. */
  id: Schema.NullOr(Schema.String),
});
export type MessageAt = typeof MessageAt.Type;

/**
 * The table `session_parts`: what sessions of engines were told beside the conversation, see
 * `docs/internals/context.md`. And what has to be known of the conversation to say what of that a session still has.
 */
export class ContextStore extends Context.Service<
  ContextStore,
  {
    readonly all: Stored<ReadonlyArray<StoredPart>>;
    /** These are all that it has there from now on. */
    readonly replace: (
      sessionId: EngineSessionId,
      place: PartPlace,
      parts: ReadonlyArray<Part | LeftOut | Tools>,
    ) => Stored<void>;
    /** Beside what it has there. */
    readonly add: (sessionId: EngineSessionId, place: PartPlace, parts: ReadonlyArray<Part>) => Stored<void>;
    /** What went with a message, and what did not. */
    readonly tell: (sessionId: EngineSessionId, news: News) => Stored<void>;
    readonly text: (sessionId: EngineSessionId, place: PartPlace, id: string) => Stored<Uint8Array | undefined>;
    /**
     * What it was told with messages, for each message that goes to it. What was told before a position is summed up. A
     * broken one is left out, and so told again. Of what has changed since, one that was not told yet begins with what the
     * last session before it on the branch knew that knew anything of it, as if that was summed up.
     */
    readonly toldFrom: (sessionId: EngineSessionId, position: number) => Stored<ReadonlyArray<KnownPart>>;
    /** When an agent of the thread last said or did something, in milliseconds since the epoch. */
    readonly lastSaid: (id: ThreadId) => Stored<number | undefined>;
    /** Forgets what it was told with messages from a position on. Of what has changed, it knows as much as before that. */
    readonly forgetFrom: (sessionId: EngineSessionId, position: number) => Stored<void>;
    /** Has it be told all that another one was told until a position, and know what that knew there. */
    readonly inherit: (inherited: Inherited) => Stored<void>;
    /** All that it was told. What was told before a position is summed up. */
    readonly shown: (sessionId: EngineSessionId, summedUpTo: number) => Stored<ReadonlyArray<ContextPart>>;

    /** The last position of a thread; nothing if it is gone. */
    readonly lastPosition: (id: ThreadId) => Stored<number | undefined>;
    /** Those that a branch shows after a position, the last first. */
    readonly marks: (branchId: BranchId, after: number) => Stored<ReadonlyArray<Mark>>;
    /** How many messages of people and answers a branch shows before a position. */
    readonly countSpoken: (branchId: BranchId, before: number) => Stored<number>;
    /** Nothing if the thread is gone. */
    readonly messageAt: (id: ThreadId, branchId: BranchId, position: number) => Stored<MessageAt | undefined>;
  }
>()("@loft/server/context/ContextStore") {}
