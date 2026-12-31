import type { PluginId } from "@loft/domain/Plugin";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Stream from "effect/Stream";

/**
 * Which connections of the plugin a person has turned off, by the keys of their rows in the settings. Loft keeps it, and
 * offers threads nothing of one that is off. A plugin asks before it reaches one: to connect, to listen, to look how it does.
 */
export class TurnedOff extends Context.Service<
  TurnedOff,
  {
    /** Of the page of another plugin, or of another one of its own, where that is named. */
    readonly has: (row: string, page?: PluginId) => Effect.Effect<boolean>;
    /** At first, and whenever one is turned off or on. */
    readonly changes: Stream.Stream<void>;
    /** To be called as one is deleted, or another one with the same key would be off from the start. */
    readonly forget: (row: string, page?: PluginId) => Effect.Effect<void>;
  }
>()("@loft/plugin/server/TurnedOff") {}
