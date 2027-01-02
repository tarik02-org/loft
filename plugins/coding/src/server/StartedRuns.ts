import type { ThreadId } from "@loft/domain/Thread";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

/** A run on a host, whichever account sees it. */
export interface StartedRun {
  readonly threadId: ThreadId;
  /** Of its host. */
  readonly address: string;
  readonly repository: string;
  readonly run: number;
}

/** The runs of workflows and pipelines that threads have started themselves. */
export class StartedRuns extends Context.Service<
  StartedRuns,
  {
    readonly add: (one: StartedRun) => Effect.Effect<void>;
    readonly has: (one: StartedRun) => Effect.Effect<boolean>;
  }
>()("@loft/plugin-coding/server/StartedRuns") {}
