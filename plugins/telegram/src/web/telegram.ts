import { asking } from "@loft/plugin/client/ask";
import { usePluginChange } from "@loft/plugin/client/change";
import { makePluginContext } from "@loft/plugin/client/shared";
import { useQuery } from "@tanstack/react-query";

import { PLUGIN } from "../Bot.ts";
import type { BotId, SaveBot } from "../Bot.ts";
import type { Client } from "../client/client.ts";
import { TOPICS } from "../topics.ts";

/** How all components here ask the plugin's half in the server. */
export const { within, useShared: useTelegram } = makePluginContext<Client["Service"]>();

/** Nothing until they are known. */
export function useBots() {
  const client = useTelegram();
  return useQuery({
    queryKey: [PLUGIN, TOPICS.bots],
    queryFn: asking(() => client.bots()),
    staleTime: Infinity,
  });
}

/** The groups of a bot, with how much of each is kept. That goes up with each message, so it is asked each time. */
export function useGroups(id: BotId) {
  const client = useTelegram();
  return useQuery({
    queryKey: [PLUGIN, TOPICS.bots, "groups", id],
    queryFn: asking(() => client.groups({ id })),
    staleTime: 0,
  });
}

export function useSaveBot() {
  const client = useTelegram();
  return usePluginChange(PLUGIN, (wanted: SaveBot) => client.save(wanted));
}

export function useRemoveBot() {
  const client = useTelegram();
  return usePluginChange(PLUGIN, (id: BotId) => client.remove({ id }));
}

export function useForgetGroup(id: BotId) {
  const client = useTelegram();
  return usePluginChange(PLUGIN, (chatId: string) => client.forget({ id, chatId }));
}
