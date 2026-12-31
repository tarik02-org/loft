import type { CallId } from "@loft/domain/CallId";
import type * as Thread from "@loft/domain/Thread";
import type { McpWaiting } from "@loft/mcp/McpConnection";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

export interface SentCallId {
  readonly threadId: Thread.ThreadId;
  readonly callId: CallId;
}

export interface SentCallState {
  /** A request went out, and nobody was there to hear how it ended. */
  readonly isLost: boolean;
  /** How often an MCP server has asked something. */
  readonly round: number;
  /** What it asked last, to go on from. */
  readonly waiting: McpWaiting | null;
}

/**
 * How far a call got before a restart. Built-ins that cannot repeat a side effect use the same sent marker as
 * plugins and MCP servers.
 */
export class SentCalls extends Context.Service<
  SentCalls,
  {
    readonly state: (call: SentCallId) => Effect.Effect<SentCallState>;
    /** To be said before the request goes out. */
    readonly sent: (call: SentCallId) => Effect.Effect<void>;
    /** The server did not take it, so it can be made again. */
    readonly refused: (call: SentCallId) => Effect.Effect<void>;
    /** The server put it aside until its questions are answered. */
    readonly asked: (call: SentCallId, waiting: McpWaiting) => Effect.Effect<void>;
    /** Keeps the beginning of an answer that only a script saw. */
    readonly answered: (call: SentCallId, output: string) => Effect.Effect<void>;
    /** Writes the answers to the calls of a script anew, for what is to be hidden in them. */
    readonly hide: (script: SentCallId, hidden: (output: string) => string) => Effect.Effect<void>;
    /** What the calls of a script answered, by their ids. */
    readonly outputs: (script: SentCallId) => Effect.Effect<ReadonlyMap<CallId, string>>;
    /**
     * Forgets a call and those a script of it made, once the transcript has its result. Not sooner: until then, the
     * call would run again after a restart.
     */
    readonly ended: (call: SentCallId) => Effect.Effect<void>;
  }
>()("@loft/server/mcp/SentCalls") {}
