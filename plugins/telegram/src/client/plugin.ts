import * as ClientPlugin from "@loft/plugin/client/ClientPlugin";
import * as Layer from "effect/Layer";

import { PLUGIN } from "../Bot.ts";
import { Client, makeClient } from "./client.ts";

/** What the app knows of the plugin, however it is drawn. */
export const telegramClient = ClientPlugin.make({
  id: PLUGIN,
  name: "Telegram",
  description: "Telegram bots that Loft uses.",
  layer: Layer.effect(Client, makeClient),
});
