import type * as Thread from "@loft/domain/Thread";
import type { LeaseLost } from "@loft/engine/Engine";
import type * as Tool from "@loft/engine/Tool";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

import type { ThreadMeta } from "../history/ThreadStore.ts";
import type { HandingOn } from "./handingOn.ts";
import type { KeptLease } from "./keptLeases.ts";
import type { WhatToStart } from "./whatToStart.ts";

/** How many of a thread's subagents may work at once. */
export const AT_ONCE = 5;

/**
 * A subagent is a thread with a parent. What it answers comes to the parent as a message, so neither waits for the
 * other, and either may be cut off by a restart.
 */
export class Subagents extends Context.Service<
  Subagents,
  {
    /** With which an agent has some. */
    readonly tools: (
      parent: Pick<Thread.Thread, "id" | "projectId">,
      makes: Pick<WhatToStart, "forChild"> & Pick<HandingOn, "take">,
    ) => Effect.Effect<ReadonlyArray<Tool.Tool>>;
    /**
     * Hands whoever asked for it what an agent whose turn is over has to say: the one that a subagent works for, that
     * began the project, or that wrote to the thread. Not while something will still wake it, nor before it was asked
     * whether it is done. Answers whether it is: if not, it goes on.
     */
    readonly report: (
      thread: ThreadMeta,
      failed: boolean,
      guarded: KeptLease["guarded"],
    ) => Effect.Effect<boolean, LeaseLost>;
    /** Tells who waits for an answer of a thread that its model cannot answer for long, and until when. Once each. */
    readonly sayLimit: (
      thread: Pick<ThreadMeta, "id" | "title" | "parent" | "pendingFailover">,
      guarded: KeptLease["guarded"],
    ) => Effect.Effect<void, LeaseLost>;
    /** Tells who asked for something that its agent never had that nothing comes of it, as its wait was ended. */
    readonly sayNotBegun: (thread: ThreadMeta, guarded: KeptLease["guarded"]) => Effect.Effect<void, LeaseLost>;
    /** Takes one out of the queue and tells whoever waits for it, unless it has already left. */
    readonly cancelStart: (
      thread: ThreadMeta,
      report: Pick<Thread.ReportItem, "state" | "text">,
      why?: string,
    ) => Effect.Effect<boolean>;
    /** Tells who still waits for an answer of these that none comes, as they are about to be deleted. */
    readonly giveUp: (ids: ReadonlyArray<Thread.ThreadId>) => Effect.Effect<void>;
    /** Stops one that an agent does not need any more, with its subagents, and without a word of that to it. */
    readonly stopFor: (asker: Thread.ThreadId, thread: ThreadMeta) => Effect.Effect<void>;
    readonly stopAll: (parentId: Thread.ThreadId) => Effect.Effect<void>;
  }
>()("@loft/server/agent/Subagents") {}
