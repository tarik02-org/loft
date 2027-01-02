import { Calls } from "@loft/plugin/client/Calls";
import { CardFacts } from "@loft/plugin/client/CardFacts";
import * as ClientPlugin from "@loft/plugin/client/ClientPlugin";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { ISSUES, PULLS, REPOS } from "./calls.ts";
import { Client, makeCoding } from "./coding.ts";
import { makeFacts } from "./facts.tsx";

/** What the app knows of the plugin, however it is drawn. */
export const codingClient = ClientPlugin.make({
  id: "coding",
  name: "Coding",
  description: "Changes, pull requests, issues and checks in tabs.",
  layer: Layer.unwrap(Effect.map(Client, (client) => CardFacts.add(...makeFacts(client)))).pipe(
    Layer.merge(Calls.add(PULLS, ISSUES, REPOS)),
    Layer.provideMerge(Layer.effect(Client, makeCoding())),
  ),
});
