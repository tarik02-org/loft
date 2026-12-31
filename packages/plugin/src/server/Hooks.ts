import { Opening } from "../Opening.ts";
import type { PluginHook } from "./Hook.ts";

/**
 * Lets services outside tell the plugin of something, at addresses that it gives out: `Hook.ts`. Loft lets in those that
 * show what the address says, within its limits, and the plugin hears of no other.
 */
export class Hooks extends Opening<
  Hooks,
  PluginHook,
  {
    /** Where requests for a key of such a name go. */
    readonly addressOf: (
      hook: string,
      key: string,
    ) => {
      readonly path: string;
      /** The whole address, where the server can be reached from outside. */
      readonly url: string | null;
    };
  }
>()("@loft/plugin/server/Hooks") {}
