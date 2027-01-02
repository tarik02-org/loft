import { Calls } from "@loft/plugin/client/Calls";
import * as ClientPlugin from "@loft/plugin/client/ClientPlugin";
import * as Layer from "effect/Layer";

import { PLUGIN } from "../topics.ts";
import { CALLS } from "./calls.ts";
import { Client, makeClient } from "./clusters.ts";

/** What the app knows of the plugin, however it is drawn. */
export const kubernetesClient = ClientPlugin.make({
  id: PLUGIN,
  name: "Kubernetes",
  description: "Kubernetes clusters for agents.",
  layer: Layer.merge(Layer.effect(Client, makeClient), Calls.add(CALLS)),
});
