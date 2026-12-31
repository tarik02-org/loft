import * as ClientPlugin from "@loft/plugin/client/ClientPlugin";
import * as Layer from "effect/Layer";

import { PLUGIN } from "../topics.ts";
import { Client, makeClient } from "./freshness.ts";

/** What the app knows of the plugin, however it is drawn. */
export const modelsDevClient = ClientPlugin.make({
  id: PLUGIN,
  name: "models.dev",
  description: "How fresh the data is.",
  layer: Layer.effect(Client, makeClient),
});
