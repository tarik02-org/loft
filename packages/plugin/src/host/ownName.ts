import type { PluginId } from "@loft/domain/Plugin";
import * as Effect from "effect/Effect";

/** Whether a name is of the plugin: its ID, or one that begins with it, such as `coding/notice` or `aperture:here`. */
const isOf = (id: PluginId, name: string): boolean => name.split(/[/:]/, 1)[0] === id;

/**
 * Lets a plugin add only what has a name of its own. By that it is found, and goes when the plugin's data is deleted; one
 * under the name of another plugin would take the place of what that has.
 */
export const underOwnName = <A, E, R>(
  id: PluginId,
  { what, name, isWhole = false }: { readonly what: string; readonly name: string; readonly isWhole?: boolean },
  add: Effect.Effect<A, E, R>,
): Effect.Effect<A, E, R> =>
  (isWhole ? name === id : isOf(id, name))
    ? add
    : Effect.die(new Error(`The ID ${name} of ${what} ${isWhole ? "is not" : "does not begin with"} ${id}`));
