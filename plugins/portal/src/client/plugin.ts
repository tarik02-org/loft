import { Calls } from "@loft/plugin/client/Calls";
import * as ClientPlugin from "@loft/plugin/client/ClientPlugin";
import * as Layer from "effect/Layer";

import { PLUGIN } from "../topics.ts";
import { CALLS } from "./calls.ts";
import { Client, makeClient } from "./portals.ts";

/** What the app knows of the plugin, however it is drawn. */
export const portalClient = ClientPlugin.make({
  id: PLUGIN,
  name: "Portal",
  description: "Share dev servers and crafts at their own addresses.",
  layer: Layer.mergeAll(Layer.effect(Client, makeClient), Calls.add(CALLS)),
});
