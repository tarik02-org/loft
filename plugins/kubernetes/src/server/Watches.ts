import type { ThreadId } from "@loft/domain/Thread";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

import type { NewWatch, Watch, WatchId } from "../Watch.ts";

/** What threads wait for in clusters: each is woken once that has come. */
export class Watches extends Context.Service<
  Watches,
  {
    readonly list: (threads?: ReadonlyArray<ThreadId>) => Effect.Effect<ReadonlyArray<Watch>>;
    readonly add: (watch: Omit<NewWatch, "id" | "since">) => Effect.Effect<void>;
    readonly stop: (id: WatchId) => Effect.Effect<void>;
    /** Looks at all that somebody waits for, and at nothing else, for as long as it runs. Of several servers, one does. */
    readonly work: Effect.Effect<never>;
  }
>()("@loft/plugin-kubernetes/server/Watches") {}
