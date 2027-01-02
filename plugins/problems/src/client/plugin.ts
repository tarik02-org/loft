import { Calls } from "@loft/plugin/client/Calls";
import * as ClientPlugin from "@loft/plugin/client/ClientPlugin";
import * as Layer from "effect/Layer";

import { PROBLEMS } from "../Problem.ts";
import { CALLS } from "./calls.ts";
import { Client, makeProblems } from "./problems.ts";

/** What the app knows of the plugin, however it is drawn. */
export const problemsClient = ClientPlugin.make({
  id: PROBLEMS,
  name: "Problems",
  description: "Agents report what hinders them in Loft, and learn what you or other agents did about it.",
  layer: Layer.mergeAll(Layer.effect(Client, makeProblems()), Calls.add(CALLS)),
});
