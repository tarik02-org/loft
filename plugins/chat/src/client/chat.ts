import { clientOf } from "@loft/plugin/client/OtherHalf";
import { asking } from "@loft/plugin/client/ask";
import { usePluginChange } from "@loft/plugin/client/change";
import { useThread } from "@loft/plugin/client/known";
import { makePluginContext } from "@loft/plugin/client/shared";
import { useQuery } from "@tanstack/react-query";
import * as Context from "effect/Context";
import type { ThreadId } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";

import { CHAT } from "../contract/Chat.ts";
import type { ConnectionId } from "../contract/Chat.ts";
import { ChatRpcs, SENT_AGAIN } from "../ChatRpcs.ts";
import type { Fields, Rule } from "../rules.ts";
import { TOPICS } from "../topics.ts";

/** Asks the server's half. */
export const makeChat = Effect.fn("makeChat")(function* () {
  const client = yield* clientOf(ChatRpcs, SENT_AGAIN);

  return { client };
});

/** What the plugin knows here, for whatever draws it. */
export class Client extends Context.Service<Client, Effect.Success<ReturnType<typeof makeChat>>>()("chat/Client") {}
export const { within, useShared } = makePluginContext<Effect.Success<ReturnType<typeof makeChat>>>();
const useClient = () => useShared().client;

/** The server tells when they are to be read again. */
export function useChats() {
  const client = useClient();
  return useQuery({
    queryKey: [CHAT, TOPICS.connections, "list"],
    staleTime: Infinity,
    queryFn: asking(() => client.list()),
  });
}

/** What a person has said of a workspace, and what more a rule can be about. */
export function useRules(connectionId: ConnectionId) {
  const client = useClient();
  return useQuery({
    queryKey: [CHAT, TOPICS.connections, "rules", connectionId],
    staleTime: Infinity,
    queryFn: asking(() => client.rules({ connectionId })),
  });
}

/** What became of what an agent said to places. */
export function useReplies(threadId: ThreadId) {
  const client = useClient();
  return useQuery({
    queryKey: [CHAT, TOPICS.replies, threadId],
    staleTime: Infinity,
    queryFn: asking(() => client.replies({ threadId })),
  });
}

/** Whom an agent means by an ID in what it said to a place. */
export function useMentioned(threadId: ThreadId, place: string, id: string) {
  const client = useClient();
  return useQuery({
    queryKey: [CHAT, TOPICS.replies, "mentioned", threadId, place, id],
    staleTime: Infinity,
    queryFn: asking(() => client.mentioned({ threadId, place, id })),
  });
}

/** Where else what a thread asks goes. It is asked again as a turn begins or ends there, or somebody writes to it. */
export function useAsks(threadId: ThreadId) {
  const client = useClient();
  const { thread } = useThread(threadId);
  const key = [CHAT, TOPICS.connections, "asks", threadId];
  return useQuery({
    queryKey: [...key, thread?.state, thread?.updatedAt],
    staleTime: Infinity,
    // Nothing goes away for the moment that it takes to ask.
    placeholderData: (before, query) => (query?.queryKey[3] === threadId ? before : undefined),
    queryFn: asking(() => client.asks({ threadId })),
  });
}

export function useIsHandedOn(move: string) {
  const client = useClient();
  return useQuery({
    queryKey: [CHAT, TOPICS.replies, "move", move],
    staleTime: Infinity,
    queryFn: asking(() => client.isHandedOn({ move })),
  });
}
export function useTakeBack() {
  const client = useClient();
  return usePluginChange(CHAT, (move: string) => client.takeBack({ move }));
}

export function useSaveRule(connectionId: ConnectionId) {
  const client = useClient();
  return usePluginChange(CHAT, (rule: Rule) => client.saveRule({ connectionId, ...rule }));
}

export function useListen(connectionId: ConnectionId) {
  const client = useClient();
  return usePluginChange(CHAT, (said: { readonly place: string; readonly to: Fields["listensTo"] }) =>
    client.listen({ connectionId, ...said }),
  );
}

export function useLinkAccount() {
  const client = useClient();
  return usePluginChange(CHAT, (connectionId: ConnectionId) => client.link({ connectionId }));
}

export function useUnlinkAccount() {
  const client = useClient();
  return usePluginChange(CHAT, (connectionId: ConnectionId) => client.unlink({ connectionId }));
}
