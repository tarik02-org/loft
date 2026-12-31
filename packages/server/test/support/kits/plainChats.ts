import { Connections } from "@loft/plugin-chat/contract/Connections";
import { makePlainChats } from "@loft/plugin-chat/testing/plainChats";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";

/** The same as a plugin, in the place of `plugins/chat`. */
export const makeChats = () => {
  const { layer, ...chats } = makePlainChats();
  const plugin = ServerPlugin.make({ id: "chat", name: "Chat", description: "", gives: [Connections], layer });
  return { ...chats, plugin };
};
