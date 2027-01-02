import type { Stored } from "@loft/database/Store";
import type { ThreadId } from "@loft/domain/Thread";
import * as Context from "effect/Context";

import type { Watch, WatchId } from "../Watch.ts";

/** What threads wait for. */
export class WatchStore extends Context.Service<
  WatchStore,
  {
    /** Those of these threads, or of all. */
    readonly list: (threads?: ReadonlyArray<ThreadId>) => Stored<ReadonlyArray<Watch>>;
    /** Takes the place of what the thread had for the same. */
    readonly put: (watch: Omit<Watch, "count" | "problem">) => Stored<void>;
    /** It was told the next thing after `count` others. Another server may have been first, and then nothing changes. */
    readonly told: (id: WatchId, count: number, what: Watch["told"]) => Stored<void>;
    /** It is well again, which nobody is told. */
    readonly recovered: (id: WatchId) => Stored<void>;
    readonly trouble: (ids: ReadonlyArray<WatchId>, problem: string | null) => Stored<void>;
    readonly remove: (id: WatchId) => Stored<void>;
  }
>()("@loft/plugin-kubernetes/server/WatchStore") {}
