import type { Open } from "@loft/plugin/Opening";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Stream from "effect/Stream";

import type { ForgeAdapter } from "../contract/Adapters.ts";
import type { ForgeKind } from "../contract/Forge.ts";

/** The kinds of hosts that there are, by the plugins that run now. */
export class Forges extends Context.Service<
  Forges,
  {
    /** For what comes to `Adapters`. */
    readonly take: Open<ForgeAdapter>["add"];
    readonly adapters: Effect.Effect<ReadonlyMap<ForgeKind, ForgeAdapter>>;
    /** Now, and whenever there are others. */
    readonly changes: Stream.Stream<ReadonlyMap<ForgeKind, ForgeAdapter>>;
  }
>()("@loft/plugin-coding/server/Forges") {}
