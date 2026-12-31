import { McpStoreFailed } from "@loft/mcp/McpError";
import type { McpWebhookStore } from "@loft/mcp/McpWebhooks";
import * as Effect from "effect/Effect";

import { Secrets } from "../secrets/Secrets.ts";
import { SubscriptionStore } from "./SubscriptionStore.ts";

const storeFailed = (detail: string) => () => Effect.fail(new McpStoreFailed({ detail }));

export const subscriptionPlace = (key: string) => `subscription:${key}`;

/** The webhook that a subscription has beside all else. One that is over has none. */
export const makeWebhookStore = Effect.fn("makeWebhookStore")(function* (options: {
  /** None where servers cannot reach us. */
  readonly urlOf: (key: string) => string | null;
  readonly onGranted: (key: string) => Effect.Effect<void>;
}) {
  const subscriptions = yield* SubscriptionStore;
  const secrets = yield* Secrets;
  const store: McpWebhookStore = {
    get: Effect.fn("WebhookStore.get")(
      function* (key) {
        const url = options.urlOf(key);
        const row = yield* subscriptions.hook(key);
        if (row === undefined || url === null) {
          return null;
        }
        const { sealed, ...webhook } = row;
        return { ...webhook, key, url, secret: yield* secrets.open(sealed, subscriptionPlace(key)) };
      },
      Effect.catchTags({
        SqlError: storeFailed("the webhook was not read"),
        RowBroken: storeFailed("the webhook is broken"),
        SealBroken: storeFailed("the webhook's secret was sealed with another key"),
      }),
    ),
    put: Effect.fn("WebhookStore.put")(
      function* ({ key, secret, id, cursor }) {
        const sealed = yield* secrets.seal(secret, subscriptionPlace(key));
        yield* subscriptions.putHook(key, { sealed, id, cursor });
      },
      Effect.catchTag("SqlError", storeFailed("the webhook was not written")),
    ),
    update: Effect.fn("WebhookStore.update")(
      function* (key, change) {
        yield* subscriptions.changeHook(key, change);
        if (typeof change.id === "string") {
          yield* options.onGranted(key);
        }
      },
      Effect.catchTag("SqlError", storeFailed("the webhook was not written")),
    ),
  };
  return store;
});
