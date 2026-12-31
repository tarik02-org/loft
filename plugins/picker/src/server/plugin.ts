import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import * as Layer from "effect/Layer";

import { ABOUT } from "../about.ts";

/** All of it is in the app. */
export const pickerPlugin = ServerPlugin.make({ ...ABOUT, layer: Layer.empty });

export default pickerPlugin;
