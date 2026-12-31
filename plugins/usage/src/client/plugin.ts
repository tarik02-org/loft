import * as ClientPlugin from "@loft/plugin/client/ClientPlugin";
import { ModelLimits } from "@loft/plugin/client/ModelLimits";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { createElement } from "react";

import { PLUGIN } from "../topics.ts";
import { Client, makeClient, within } from "./days.ts";
import { KnownLimits } from "./limits.tsx";

/** What the app knows of the plugin, however it is drawn. */
export const usageClient = ClientPlugin.make({
  id: PLUGIN,
  name: "Usage",
  description: "What agents used, what it cost, and how much is left.",
  layer: Layer.unwrap(
    Effect.map(Client, (client) => ModelLimits.add((props) => within(client)(createElement(KnownLimits, props)))),
  ).pipe(Layer.provideMerge(Layer.effect(Client, makeClient))),
});
