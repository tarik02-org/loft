import type { PluginId, PluginProblem } from "@loft/domain/Plugin";
import type { Projection } from "@loft/plugin/server/Projection";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import type * as Stream from "effect/Stream";

/** Keeps the tables filled that plugins make of what threads say: `docs/internals/history.md`, "Projections". */
export class Projections extends Context.Service<
  Projections,
  {
    /** Goes on with it for as long as the scope is open. */
    readonly register: (plugin: PluginId, projection: Projection) => Effect.Effect<void, never, Scope.Scope>;
    /** What there is of its tables is forgotten with them. Within a transaction of who deletes those. */
    readonly forgetPlugin: (plugin: PluginId) => Effect.Effect<void>;
    /** Those that stopped, as they failed again and again: now, and whenever that changes. */
    readonly problems: Stream.Stream<ReadonlyMap<PluginId, ReadonlyArray<PluginProblem>>>;
  }
>()("@loft/server/projections/Projections") {}
