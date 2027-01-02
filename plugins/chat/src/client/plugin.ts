import { Calls } from "@loft/plugin/client/Calls";
import * as ClientPlugin from "@loft/plugin/client/ClientPlugin";
import * as Layer from "effect/Layer";

import { CHAT } from "../contract/Chat.ts";
import { CALLS } from "./calls.ts";
import { Client, makeChat } from "./chat.ts";

/** What the app knows of the plugin, however it is drawn. */
export const chatClient = ClientPlugin.make({
  id: CHAT,
  name: "Chat",
  description: "Talk to agents from chats such as Slack.",
  layer: Layer.mergeAll(Layer.effect(Client, makeChat()), Calls.add(CALLS)),
});
