import { Calls } from "@loft/plugin/client/Calls";
import * as ClientPlugin from "@loft/plugin/client/ClientPlugin";
import * as Layer from "effect/Layer";

import { AUTOMATION } from "../Automation.ts";
import { Client, makeAutomation } from "./automation.ts";
import { CALLS } from "./calls.ts";

/** What the app knows of the plugin, however it is drawn. */
export const automationClient = ClientPlugin.make({
  id: AUTOMATION,
  name: "Automations",
  description: "Start agents at a set time, on a schedule, or when a service sends a request.",
  layer: Layer.mergeAll(Layer.effect(Client, makeAutomation()), Calls.add(CALLS)),
});
