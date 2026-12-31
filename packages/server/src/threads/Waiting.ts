import type { PluginId } from "@loft/domain/Plugin";
import type { ThreadId } from "@loft/domain/Thread";
import type { WaitsFor } from "@loft/domain/WaitsFor";
import type { WaitingFor } from "@loft/plugin/server/Waits";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";

/** Says what will wake threads by themselves. Whoever wants to know whether one is done, or only rests, asks here. */
export class Waiting extends Context.Service<
  Waiting,
  {
    /**
     * As if its agent rested already, so that it can be asked at the end of a run. Nothing if nothing will ever wake it:
     * then it is done, or waits for the person.
     */
    readonly of: (id: ThreadId) => Effect.Effect<ReadonlyArray<WaitsFor>>;
    /** Of all threads that wait for something. */
    readonly all: Effect.Effect<ReadonlyMap<ThreadId, ReadonlyArray<WaitsFor>>>;
    /** What a plugin has threads wait for. */
    readonly register: (plugin: PluginId, waits: WaitingFor) => Effect.Effect<void, never, Scope.Scope>;
  }
>()("@loft/server/threads/Waiting") {}
