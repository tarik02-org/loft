import { ask } from "@loft/database/Store";
import type { SubscriptionId } from "@loft/domain/Subscription";
import type { McpConnection } from "@loft/mcp/McpConnection";
import type { McpEvent, McpEventType, McpWebhookTarget } from "@loft/mcp/McpEvents";
import { makeWebhooks } from "@loft/mcp/McpWebhooks";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";

import { Site } from "../site/Site.ts";
import type { SubscriptionChanges } from "./subscriptionChanges.ts";
import type { SubscriptionNews } from "./subscriptionNews.ts";
import { SubscriptionStore } from "./SubscriptionStore.ts";
import type { Kept } from "./SubscriptionStore.ts";
import { makeWebhookStore } from "./webhookStore.ts";

/** Where servers send events to, with a key after it. */
export const HOOKS_PATH = "/api/hooks/events";

/** Whether the server goes on to send to the webhook, also while nobody here keeps it. */
const isGranted = ({ hookId, hookUntil }: Kept, now: number): boolean =>
  hookId !== null && (hookUntil === null || hookUntil > now);

interface Options {
  readonly subscriptions: SubscriptionChanges;
  readonly news: SubscriptionNews;
  readonly take: (subscription: Kept, event: McpEvent) => Effect.Effect<void>;
}

/** Has servers send events to a webhook of ours, where they do that and reach us. */
export const makeWebhookDelivery = Effect.fn("makeWebhookDelivery")(function* ({ subscriptions, news, take }: Options) {
  const { change, announce } = news;
  const store = yield* SubscriptionStore;
  const { publicHome, isReached } = yield* Site;
  const urlOf = (key: string) => (publicHome === null ? null : `${publicHome}${HOOKS_PATH}/${key}`);

  /** Those whose server does not take our webhook. They are listened for, until the next start. */
  const withoutHook = new Set<SubscriptionId>();
  /** Those whose server gave its webhook up, so it has to be asked for again. */
  const givenUp = new Set<SubscriptionId>();
  /** What to do once a server took a webhook, by its key. */
  const granted = new Map<string, Effect.Effect<void>>();

  const hooks = yield* makeWebhookStore({
    urlOf,
    onGranted: (key) => Effect.suspend(() => granted.get(key) ?? Effect.void),
  });
  const webhooks = makeWebhooks({
    store: hooks,
    deliver: Effect.fnUntraced(function* ({ key }, delivery) {
      const subscription = yield* ask(store.ofHook(key));
      if (subscription === undefined) {
        return;
      }
      yield* Match.valueTags(delivery, {
        Event: ({ event }) => take(subscription, event),
        Gap: () => Effect.andThen(subscriptions.missed(subscription), announce),
        Ended: () =>
          Effect.gen(function* () {
            yield* hooks.update(key, { id: null });
            givenUp.add(subscription.id);
            yield* change;
          }),
      });
    }),
  });

  return {
    /** Where the events of one are to be sent; nothing if it has to be listened for. */
    targetOf: Effect.fnUntraced(function* (subscription: Kept, { deliveries }: McpEventType) {
      const url = urlOf(subscription.hookKey);
      // A server that does not check the address takes it, and then its events never arrive.
      return url === null || !deliveries.includes("Webhook") || withoutHook.has(subscription.id) || !(yield* isReached)
        ? undefined
        : ({ name: subscription.event, arguments: subscription.arguments, url } satisfies McpWebhookTarget);
    }),
    /** Has the server send them for as long as it goes on. `onStarted` hears whether some may have been missed. */
    keep: Effect.fnUntraced(function* (
      subscription: Kept,
      { events }: McpConnection,
      url: string,
      onStarted: (isMissing: boolean) => Effect.Effect<void>,
    ) {
      const { cursor, hookKey: key, event, arguments: input } = subscription;
      const isKept = isGranted(subscription, yield* Clock.currentTimeMillis);
      if (!isKept) {
        yield* webhooks.add({ key, url, event, arguments: input, ...(cursor === null ? {} : { cursor }) });
      }
      yield* Effect.acquireUseRelease(
        Effect.sync(() => granted.set(key, onStarted(cursor === null && !isKept))),
        () => webhooks.keep(events, key),
        () => Effect.sync(() => granted.delete(key)),
      );
    }),
    /** The server does not send there: from now on it is listened for. */
    doWithout: ({ id }: Pick<Kept, "id">): void => {
      withoutHook.add(id);
    },
    isGivenUp: (id: SubscriptionId) => givenUp.has(id),
    /** It is asked for again. Answers whether it was given up. */
    askAgain: (id: SubscriptionId) => givenUp.delete(id),
    handle: webhooks.handle,
  };
});
export type WebhookDelivery = Effect.Success<ReturnType<typeof makeWebhookDelivery>>;
