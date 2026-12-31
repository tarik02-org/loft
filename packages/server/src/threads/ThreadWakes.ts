import type { ThreadId } from "@loft/domain/Thread";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

/** Who runs the agents of threads. */
export interface AgentsRun {
  /** Waking twice is harmless: the inbox says what there is to do. */
  readonly wake: (id: ThreadId) => Effect.Effect<void>;
  /** Stops the agent, with the calls that it went on without. */
  readonly stop: (id: ThreadId) => Effect.Effect<void>;
  /** The same, and its subagents, as when a person stops it. */
  readonly stopAll: (id: ThreadId) => Effect.Effect<void>;
}

/**
 * For who has put something into a thread's inbox and need not know who runs its agent. `agent`, which is above, does,
 * and what it is made of asks for it here too. Nobody waits in between: a run has begun once `wake` has returned.
 */
export class ThreadWakes extends Context.Service<
  ThreadWakes,
  AgentsRun & {
    /** From then on they run. Before it nothing is lost: who runs them begins with all that is unfinished. */
    readonly serve: (agents: AgentsRun) => Effect.Effect<void>;
  }
>()("@loft/server/threads/ThreadWakes") {}
