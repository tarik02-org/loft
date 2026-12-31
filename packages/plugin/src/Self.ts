import type { PluginId } from "@loft/domain/Plugin";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

/** The plugin itself, for its own layer. */
export class Self extends Context.Service<
  Self,
  {
    readonly id: PluginId;
    /** For people. */
    readonly name: string;
    /** Tells the app of a change that is in no table, by the name of a topic. */
    readonly tell: (topic: string) => Effect.Effect<void>;
  }
>()("@loft/plugin/Self") {}
