import type { Engine } from "@loft/engine/Engine";

import { Opening } from "../Opening.ts";

/**
 * Runs agents. The ID of the engine is that of the plugin, and any other is refused: by that its sessions are known when
 * the plugin's data is deleted. When the plugin stops, they close as if the server had stopped.
 */
export class Engines extends Opening<Engines, Engine>()("@loft/plugin/server/Engines") {}
