import type { Plugin, Provided } from "@loft/plugin/Plugin";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import type { ServerServices } from "@loft/plugin/server/ServerPlugin";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

/**
 * A plugin that takes what the server or these plugins have for others, so that a test can go the same way as they do.
 * `services` has it for as long as the plugin runs that is put into the server beside them.
 */
export function lettingOut<Services, const Needs extends ReadonlyArray<Plugin>>(
  needs: Needs,
  pick: Effect.Effect<Services, never, ServerServices | Provided<Needs[number]>>,
  /** Another one for each that a server has at once. */
  id = "app",
): { readonly plugin: Plugin; readonly services: Effect.Effect<Services> } {
  let services: Services | undefined;
  return {
    plugin: ServerPlugin.make({
      id,
      name: "App",
      description: "",
      needs,
      layer: Layer.effectDiscard(
        Effect.map(pick, (picked) => {
          services = picked;
        }),
      ),
    }),
    services: Effect.suspend(() =>
      services === undefined ? Effect.die(new Error("The plugin does not run")) : Effect.succeed(services),
    ),
  };
}
