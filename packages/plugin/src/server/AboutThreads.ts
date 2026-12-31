import type { Thread } from "@loft/domain/Thread";
import type * as Effect from "effect/Effect";

import { Opening } from "../Opening.ts";

export interface AboutThread {
  /**
   * A line for each thing that the plugin knows of a thread, such as how its pull request stands. An agent that may read
   * the thread gets them with each look at it: so they are short, and from what is known already, with its age where that
   * counts. Words of others stand in them by `inLine` of `@loft/domain/setOff`.
   */
  readonly of: (thread: Thread) => Effect.Effect<ReadonlyArray<string>>;
}

/** What agents are told of how a thread stands, beside what Loft knows itself. */
export class AboutThreads extends Opening<AboutThreads, AboutThread>()("@loft/plugin/server/AboutThreads") {}
