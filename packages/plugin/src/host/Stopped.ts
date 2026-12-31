import * as Context from "effect/Context";
import * as Effect from "effect/Effect";

/** Ends once the plugin has stopped whose effect runs. Nothing else ends what a person has started. */
export const Stopped = Context.Reference("@loft/plugin/host/Stopped", {
  defaultValue: () => ({ stopped: Effect.never as Effect.Effect<void> }),
});
