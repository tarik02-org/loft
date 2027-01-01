import type { EngineSessionId } from "@loft/domain/Engine";
import type { NotFound } from "@loft/domain/error";
import type { ThreadId } from "@loft/domain/Thread";
import type { MorePieces, PartName, PieceName, PieceText, ThreadContext } from "@loft/domain/ThreadContext";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";
import type * as Stream from "effect/Stream";

import type { LeftOut, Part } from "./part.ts";

export interface Tools extends Part {
  readonly isDeferred: boolean;
}

/** What went with a message, or did not. */
export interface News {
  readonly told: ReadonlyArray<Part>;
  readonly leftOut: ReadonlyArray<LeftOut>;
  /** The IDs of those that the agent was told to forget. */
  readonly gone: ReadonlyArray<string>;
}

/** What went with messages. */
export interface Known {
  /** What the agent still has, not summed up. */
  readonly parts: ReadonlyArray<Part>;
  /** By the IDs of the parts that tell what has changed. */
  readonly changes: ReadonlyMap<string, { readonly known: Schema.Json; readonly isForgotten: boolean }>;
}

/** What a session has from another one, until a position. */
export interface Inherited {
  readonly to: EngineSessionId;
  readonly from: EngineSessionId;
  readonly position: number;
}

/** What a thread's active session knows about its custom instructions. */
export interface KnownSessionInstructions {
  readonly prompt: ReadonlyArray<Part>;
  readonly known: Schema.Json | undefined;
  readonly isForgotten: boolean;
}

/**
 * What sessions of engines were told beside the conversation: `docs/internals/context.md`. It is written as it is told,
 * so that a person sees what an agent was given, and not what it would be given now.
 */
export class Contexts extends Context.Service<
  Contexts,
  {
    /** These are all that its instructions are made of from now on. */
    readonly instructed: (sessionId: EngineSessionId, parts: ReadonlyArray<Part | LeftOut>) => Effect.Effect<void>;
    /** Custom instruction parts already standing in this session's prompt; nothing if never instructed yet. */
    readonly instructions: (sessionId: EngineSessionId) => Effect.Effect<ReadonlyArray<Part> | undefined>;
    /** What the thread's active session knows of its custom instructions; nothing if no session was instructed yet. */
    readonly knownInstructions: (id: ThreadId) => Effect.Effect<KnownSessionInstructions | undefined, NotFound>;
    /** These are all its tools from now on. */
    readonly equipped: (sessionId: EngineSessionId, tools: ReadonlyArray<Tools>) => Effect.Effect<void>;
    /** It begins with this in place of the conversation. */
    readonly began: (sessionId: EngineSessionId, part: Part) => Effect.Effect<void>;
    /** What it was told so, by the ID of the part; the record without one. */
    readonly beginning: (sessionId: EngineSessionId, id?: string) => Effect.Effect<string | undefined>;
    readonly told: (sessionId: EngineSessionId, news: News) => Effect.Effect<void>;
    readonly known: (sessionId: EngineSessionId) => Effect.Effect<Known>;
    /** When an agent of the thread last said or did something, in milliseconds since the epoch; nothing if none has. */
    readonly lastSaid: (id: ThreadId) => Effect.Effect<number | undefined>;
    /** The engine has lost what came after a position. */
    readonly lost: (sessionId: EngineSessionId, position: number) => Effect.Effect<void>;
    /** A session took up another one at a position, with all that it was told until then. */
    readonly inherited: (inherited: Inherited) => Effect.Effect<void>;
    readonly thread: (id: ThreadId) => Effect.Effect<Omit<ThreadContext, "pendingInstructions">, NotFound>;
    /** The last position of a thread, now and whenever it is another one, for who looks at its context. */
    readonly follow: (id: ThreadId) => Stream.Stream<number, NotFound>;
    readonly text: (name: PartName) => Effect.Effect<string, NotFound>;
    /** What the conversation is made of, one by one: all of it first, and then what comes, for as long as somebody looks. */
    readonly pieces: (id: ThreadId, options: { readonly withSummedUp: boolean }) => Stream.Stream<MorePieces, NotFound>;
    /** What the agent has of one of them. */
    readonly piece: (name: PieceName) => Effect.Effect<PieceText, NotFound>;
  }
>()("@loft/server/context/Contexts") {}
