import { Calls } from "@loft/plugin/client/Calls";
import * as ClientPlugin from "@loft/plugin/client/ClientPlugin";
import * as Layer from "effect/Layer";

import { PLUGIN } from "../topics.ts";
import { CALLS } from "./calls.ts";
import { Client, makeCrafts } from "./crafts.ts";

/** What the app knows of the plugin, however it is drawn. */
export const craftsClient = ClientPlugin.make({
  id: PLUGIN,
  name: "Crafts",
  description: "Pages made by agents, in tabs beside the thread.",
  layer: Layer.mergeAll(Layer.effect(Client, makeCrafts()), Calls.add(CALLS)),
});
