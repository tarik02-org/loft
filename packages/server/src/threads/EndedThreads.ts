import type { Threads } from "@loft/plugin/server/Threads";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

type Ended = Threads["Service"]["ended"];

/** What threads came to, for plugins. `agent`, which is above, knows it: only that has their sessions. */
export class EndedThreads extends Context.Service<
  EndedThreads,
  {
    readonly get: Ended;
    /** From then on it is known. */
    readonly serve: (get: Ended) => Effect.Effect<void>;
  }
>()("@loft/server/threads/EndedThreads") {}
