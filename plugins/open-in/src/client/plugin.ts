import * as ClientPlugin from "@loft/plugin/client/ClientPlugin";
import * as Layer from "effect/Layer";

import { ABOUT } from "../about.ts";

export const openInClient = ClientPlugin.make({ ...ABOUT, layer: Layer.empty });
