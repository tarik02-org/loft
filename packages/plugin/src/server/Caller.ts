import type { ThreadId } from "@loft/domain/Thread";
import type { ProjectId } from "@loft/domain/Project";
import type * as Effect from "effect/Effect";
import * as Context from "effect/Context";

import type { Commands } from "./Commands.ts";

/** The thread whose agent calls a tool. */
export class Caller extends Context.Service<
  Caller,
  {
    readonly commands?: Commands;
    readonly threadId: ThreadId;
    readonly projectId: ProjectId;
    /** A subagent is done with its answer, and nothing can wake it. */
    readonly isSubagent: boolean;
    /** Offer tools again before the next step when a call has made more available. */
    readonly refreshTools?: Effect.Effect<void>;
  }
>()("@loft/plugin/server/Caller") {}
