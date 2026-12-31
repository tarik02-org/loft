import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import * as Layer from "effect/Layer";

import { ABOUT } from "../about.ts";

/** All of it is in the app: which editor a person has is known on their device alone. */
export const openInPlugin = ServerPlugin.make({ ...ABOUT, layer: Layer.empty });

export default openInPlugin;
