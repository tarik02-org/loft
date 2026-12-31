import type * as Effect from "effect/Effect";

import type { Called, Command } from "../client/Command.ts";
import type { InProject } from "../client/services.ts";
import { Opening } from "../Opening.ts";

/** Something to do with a key, or from the list of commands. */
export interface PluginCommand {
  readonly command: Command;
  /** What it does in any project. Without it, components say so with `useCommand`. */
  readonly run?: (called: Called | undefined) => Effect.Effect<unknown, never, InProject>;
}

export class Commands extends Opening<Commands, PluginCommand>()("@loft/plugin/web/Commands") {}
