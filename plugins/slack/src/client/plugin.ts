import * as ClientPlugin from "@loft/plugin/client/ClientPlugin";
import { Calls } from "@loft/plugin/client/Calls";
import * as Layer from "effect/Layer";

import { PLUGIN } from "../Workspace.ts";
import { CALLS } from "./calls.ts";
import { Client, makeClient } from "./client.ts";

/** What the app knows of the plugin, however it is drawn. */
export const slackClient = ClientPlugin.make({
  id: PLUGIN,
  name: "Slack",
  description: "Slack workspaces where Loft is a bot, or that agents read as you.",
  layer: Layer.merge(Layer.effect(Client, makeClient), Calls.add(CALLS)),
});
