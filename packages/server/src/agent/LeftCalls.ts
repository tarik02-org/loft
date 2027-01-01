import type { CallId } from "@loft/domain/CallId";
import type * as Thread from "@loft/domain/Thread";
import type { EngineEvent, LeaseLost } from "@loft/engine/Engine";
import type * as Tool from "@loft/engine/Tool";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";

import type { WaitingMessage } from "../history/ThreadInbox.ts";
import type { Ending } from "./heldCall.ts";

/** Leaves the enclosing call, keeping the reason for the wait with it in the same transaction. */
export const LeaveCall = Context.Reference<((write: Effect.Effect<void>) => Effect.Effect<void>) | undefined>(
  "@loft/server/agent/LeaveCall",
  { defaultValue: () => undefined },
);

/** Whether an agent at work is to read it at once, and to go on without the calls that take long. */
export const cutsIn = (message: Thread.MessageItem) =>
  message._tag === "User" && (message.from === undefined || message.from === "agent") && message.by === undefined;

/** One that only wakes the agent, for what a plugin put into the thread. */
export const isEmpty = (message: Thread.MessageItem) => message._tag === "Wake" && message.happenings.length === 0;

/** The bench is what the calls of one session of a thread work with. */
export interface BenchOptions {
  readonly threadId: Thread.ThreadId;
  /** Refuses who does not run the thread any more. */
  readonly guard: Effect.Effect<void, LeaseLost>;
  /** Fails once that is so. */
  readonly lost: Effect.Effect<never, LeaseLost>;
  /** What else there is to know of a call that has ended. In the transaction that writes it. */
  readonly completed: (result: Thread.ToolResultItem) => Effect.Effect<Thread.ToolResultItem>;
  /** What a call, a script, has called. */
  readonly callsOf: (callId: CallId) => ReadonlyArray<Thread.ScriptCall>;
  /** A call that its agent waits for has printed something. */
  readonly printed: () => void;
}

export interface Bench {
  /** The tool, whose calls an agent can go on without. `begun` are calls that an earlier process may have begun. */
  readonly hold: (tool: Tool.Tool, begun: () => ReadonlySet<CallId>) => Tool.Tool;
  /** The engine has a message. The agent goes on for it without its calls: at once, or if they take long. */
  readonly heard: (message: Pick<WaitingMessage, "id" | "message">) => Effect.Effect<void>;
  /** To be told of all that the engine tells. */
  readonly follow: (events: ReadonlyArray<EngineEvent>) => void;
  /** What the agent was told in the place of a result, if it was. */
  readonly toldOf: (callId: CallId) => Thread.ToolResultItem["left"];
  /** What a person answered to a call whose agent waited for it, for who records its result. */
  readonly lateOf: (callId: CallId) => Tool.ToolOutput | undefined;
  /** The end of what a call has printed, until its result is told. */
  readonly printedBy: (callId: CallId) => string;
  /** Runs again what goes on, after a process that ended. */
  readonly takeUp: Effect.Effect<void>;
  /** Closes what the calls work with: at once, or when the last one that goes on has ended. */
  readonly closeWith: (closing: Effect.Effect<void>) => Effect.Effect<void>;
  /** Returns once none goes on. */
  readonly settled: Effect.Effect<void>;
}

/**
 * Calls that agents go on without, as a person, or the agent that asks, wrote to them meanwhile:
 * `docs/internals/harnesses.md`. The agent is told that the call goes on, so its step ends, and it reads the message
 * with the next one. What the call comes to is a message of its own.
 */
export class LeftCalls extends Context.Service<
  LeftCalls,
  {
    /** For the calls of one session, in the scope of what they work with. */
    readonly makeBench: (options: BenchOptions) => Effect.Effect<Bench, never, Scope.Scope>;
    /** With which an agent looks at them, and stops them. */
    readonly toolFor: (id: Thread.ThreadId) => Tool.Tool;
    /** Threads with calls that go on, and that this process does not know of. */
    readonly unknown: Effect.Effect<ReadonlySet<Thread.ThreadId>>;
    readonly endAll: (id: Thread.ThreadId, ending: Ending) => Effect.Effect<void>;
    /** Ends one; answers whether it went on. */
    readonly endOne: (id: Thread.ThreadId, callId: CallId, ending: Ending) => Effect.Effect<boolean>;
    /** Ends those that the thread does not show any more, as it shows another branch. */
    readonly endStrays: (id: Thread.ThreadId) => Effect.Effect<void>;
  }
>()("@loft/server/agent/LeftCalls") {}
