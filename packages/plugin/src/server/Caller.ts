import type { ThreadId } from "@loft/domain/Thread";
import type { ProjectId } from "@loft/domain/Project";
import * as Context from "effect/Context";

/** The thread whose agent calls a tool. */
export class Caller extends Context.Service<
  Caller,
  {
    readonly threadId: ThreadId;
    readonly projectId: ProjectId;
    /** A subagent is done with its answer, and nothing can wake it. */
    readonly isSubagent: boolean;
  }
>()("@loft/plugin/server/Caller") {}
