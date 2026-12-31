import type { CallId } from "@loft/domain/CallId";
import type { NotFound, Rejected } from "@loft/domain/error";
import type * as Thread from "@loft/domain/Thread";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

/**
 * Runs threads' agents. `wake` carries no work: the inbox in the database does, so waking twice or losing a wake to a
 * crash is harmless. It is the only thing to replace when threads should run in other processes.
 */
export class AgentRunner extends Context.Service<
  AgentRunner,
  {
    readonly wake: (id: Thread.ThreadId) => Effect.Effect<void>;
    /** Has agents come to rest between two steps, once `Stopping` says that no run begins any more. */
    readonly pause: Effect.Effect<void>;
    /** Meanwhile, and only while another server is there: gives it the threads whose agents rest beside calls that go on. */
    readonly giveCalls: Effect.Effect<void>;
    /** Stops threads for good, once nothing of them runs: they can be removed then. */
    readonly forget: (ids: ReadonlyArray<Thread.ThreadId>) => Effect.Effect<void>;
    /**
     * Changes what these threads work with while nothing of them is open, here or on another server, so that all of it
     * goes on by what is so then. Refused where that cannot be. Whether their agents rest is for `change` to see.
     */
    readonly whileClosed: <A, E, R>(
      ids: ReadonlyArray<Thread.ThreadId>,
      change: Effect.Effect<A, E, R>,
    ) => Effect.Effect<A, E | NotFound | Rejected, R>;
    /**
     * Stops the agent alone, whatever still waits for it, and answers once it rests, or after ten seconds. Calls that it
     * went on without go on.
     */
    readonly rest: (id: Thread.ThreadId) => Effect.Effect<void>;
    /** The same, and ends those calls. */
    readonly giveUp: (id: Thread.ThreadId) => Effect.Effect<void>;
    /** Ends calls that the agent went on without, and that the thread does not show any more. */
    readonly endStrays: (id: Thread.ThreadId) => Effect.Effect<void>;
    /** Stops the agent with its calls and its subagents. */
    readonly stop: (id: Thread.ThreadId) => Effect.Effect<void>;
    /** Ends one call that the agent went on without. */
    readonly endCall: (id: Thread.ThreadId, callId: CallId) => Effect.Effect<void, NotFound>;
    /**
     * Has the agent go on after a run that failed or was stopped, though nobody has said anything. If there are messages
     * that it did not get, it gets those. One that works is left alone.
     */
    readonly goOn: (id: Thread.ThreadId, newId?: string) => Effect.Effect<void, NotFound | Rejected>;
    /** Has a conversation summed up now, with what the person wants kept. Answers whether there was enough of it for that. */
    readonly compact: (id: Thread.ThreadId, keep?: string) => Effect.Effect<boolean, NotFound | Rejected>;
  }
>()("@loft/server/agent/AgentRunner") {}
