import type * as Subscription from "@loft/domain/Subscription";
import type * as Thread from "@loft/domain/Thread";
import { ask } from "@loft/plugin/host/ask";
import { useQuery } from "@tanstack/react-query";

import { KEYS } from "#/connection/keys.ts";
import { loft } from "#/connection/rpc.ts";
import { useChange } from "#/queries/change.ts";

/** What a thread could hear of now: its servers are asked. */
export const useEventSources = (threadId: Thread.ThreadId) =>
  useQuery({
    queryKey: [...KEYS.eventSources, threadId],
    queryFn: () => ask(loft["subscriptions.sources"]({ threadId })),
    gcTime: 0,
  });

export const useSubscribe = (threadId: Thread.ThreadId) =>
  useChange((wanted: Subscription.NewSubscription) => loft["subscriptions.subscribe"]({ threadId, ...wanted }), {
    reads: [KEYS.subscriptions, KEYS.secrets],
  });

export const useEndSubscription = () =>
  useChange((subscriptionId: Subscription.SubscriptionId) => loft["subscriptions.end"]({ subscriptionId }), {
    reads: [KEYS.subscriptions, KEYS.secrets],
  });
