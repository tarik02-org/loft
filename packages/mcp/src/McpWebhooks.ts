import { generateWebhookSecret, verifyWebhookRequest } from "@modelcontextprotocol/client/ext/events";
import * as Duration from "effect/Duration";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import { eventOf } from "./events.ts";
import type { McpEvent, McpEvents } from "./McpEvents.ts";
import type { McpError, McpStoreFailed } from "./McpError.ts";
import { retries } from "./retries.ts";
import { fromSdk, readSdk } from "./sdk.ts";
import type { JsonObject } from "./McpContent.ts";
import { cleanLine } from "./untrusted.ts";

/** A subscription that a server delivers to our address, whether or not a connection to it is open. */
export const McpWebhook = Schema.Struct({
  /** Ours, and part of `url`: ids are the servers' to choose, so one could take that of another's subscription. */
  key: Schema.String,
  /** Where `handle` is mounted for this key, as the server reaches it. */
  url: Schema.String,
  event: Schema.String,
  arguments: Schema.Record(Schema.String, Schema.Json),
  /** The server signs with it. */
  secret: Schema.RedactedFromValue(Schema.String),
  /** None until the server took the subscription. */
  id: Schema.NullOr(Schema.String),
  cursor: Schema.NullOr(Schema.String),
  /** In milliseconds since the epoch. */
  refreshBefore: Schema.NullOr(Schema.Finite),
});
export type McpWebhook = typeof McpWebhook.Type;

export interface McpWebhookStore {
  readonly get: (key: string) => Effect.Effect<McpWebhook | null, McpStoreFailed>;
  readonly put: (webhook: McpWebhook) => Effect.Effect<void, McpStoreFailed>;
  /** Changes these fields only: deliveries and refreshes come at the same time. */
  readonly update: (
    key: string,
    change: Partial<Pick<McpWebhook, "id" | "cursor" | "refreshBefore">>,
  ) => Effect.Effect<void, McpStoreFailed>;
}

export type McpWebhookDelivery =
  /** `deliveryId` is the same when the server sends it again. */
  | { readonly _tag: "Event"; readonly deliveryId: string; readonly event: McpEvent }
  | { readonly _tag: "Gap" }
  /** The server gave the subscription up. `keep` asks for it again at its next refresh. */
  | { readonly _tag: "Ended"; readonly detail: string };

export interface McpWebhooks {
  /** Stores a new subscription. `keep` then makes it. */
  readonly add: (options: {
    readonly key: string;
    readonly url: string;
    readonly event: string;
    readonly arguments: JsonObject;
    readonly cursor?: string;
  }) => Effect.Effect<McpWebhook, McpStoreFailed>;
  /**
   * Subscribes and refreshes for as long as it runs; start it again after a restart. Deliveries do not need it to run
   * until the server's grant ends. It fails when the server refuses the subscription.
   */
  readonly keep: (events: McpEvents, key: string) => Effect.Effect<void, McpError>;
  /** Answers one request of a server. It needs no sign-in: the signature is what counts. */
  readonly handle: (
    key: string,
  ) => Effect.Effect<HttpServerResponse.HttpServerResponse, never, HttpServerRequest.HttpServerRequest>;
}

/** Part of the grant after which it is refreshed. */
const REFRESH_AT = 0.75;
const MIN_REFRESH_MS = 1000;
/** A grant without an end is refreshed too: a server that could not reach us for a while waits for that. */
const MAX_REFRESH_MS = Duration.toMillis("1 hour");

const targetOf = (webhook: McpWebhook) => ({
  name: webhook.event,
  arguments: webhook.arguments,
  url: webhook.url,
});

/**
 * Receives events by webhook in a way that survives a restart. The SDK's own receiver says "delivered" once an event is
 * in its memory, and forgets its subscriptions with the process; here the server is told only after `deliver` is done.
 */
export const makeWebhooks = (options: {
  readonly store: McpWebhookStore;
  /** Must have stored it when it succeeds. If it fails, the server sends it again. */
  readonly deliver: (webhook: McpWebhook, delivery: McpWebhookDelivery) => Effect.Effect<void, McpStoreFailed>;
}): McpWebhooks => {
  const { store, deliver } = options;

  const refresh = Effect.fn("McpWebhooks.refresh")(function* (events: McpEvents, key: string) {
    const webhook = yield* store.get(key);
    if (webhook === null) {
      return null;
    }
    const grant = yield* events.subscribeWebhook(targetOf(webhook), {
      secret: webhook.secret,
      cursor: webhook.cursor,
    });
    if (grant.hasGap) {
      yield* deliver(webhook, { _tag: "Gap" });
    }
    yield* store.update(key, { id: grant.id, cursor: grant.cursor, refreshBefore: grant.refreshBefore });
    const leftMs =
      grant.refreshBefore === null ? MAX_REFRESH_MS : grant.refreshBefore - (yield* Clock.currentTimeMillis);
    return Math.min(MAX_REFRESH_MS, Math.max(MIN_REFRESH_MS, leftMs * REFRESH_AT));
  });

  const accept = Effect.fn("McpWebhooks.accept")(function* (webhook: McpWebhook, request: Request) {
    const secret = Redacted.value(webhook.secret);
    const verified = yield* fromSdk(() =>
      verifyWebhookRequest(request, {
        forSubscription: (id) => (id === webhook.id ? [secret] : undefined),
        // The server checks our address before it says the id.
        pending: () => [secret],
      }),
    );
    switch (verified.kind) {
      case "verification":
      case "rejected":
        return HttpServerResponse.fromWeb(verified.response);
      case "event": {
        const event = yield* readSdk(() => eventOf(verified.event));
        yield* deliver(webhook, { _tag: "Event", deliveryId: verified.webhookId, event });
        if (typeof verified.event.cursor === "string") {
          yield* store.update(webhook.key, { cursor: verified.event.cursor });
        }
        break;
      }
      case "gap":
        yield* deliver(webhook, { _tag: "Gap" });
        yield* store.update(webhook.key, { cursor: verified.cursor });
        break;
      case "terminated":
        yield* deliver(webhook, { _tag: "Ended", detail: cleanLine(verified.error.message) });
        break;
    }
    return HttpServerResponse.empty({ status: 204 });
  });

  return {
    add: Effect.fn("McpWebhooks.add")(function* ({ key, url, event, arguments: input, cursor }) {
      const webhook: McpWebhook = {
        key,
        url,
        event,
        arguments: input,
        secret: Redacted.make(yield* Effect.sync(generateWebhookSecret)),
        id: null,
        cursor: cursor ?? null,
        refreshBefore: null,
      };
      yield* store.put(webhook);
      return webhook;
    }),
    keep: Effect.fn("McpWebhooks.keep")(function* (events, key) {
      for (;;) {
        const waitMs = yield* refresh(events, key).pipe(
          Effect.retry({ schedule: retries, while: ({ _tag }) => _tag === "McpUnreachable" }),
        );
        if (waitMs === null) {
          return;
        }
        yield* Effect.sleep(waitMs);
      }
    }),
    handle: Effect.fn("McpWebhooks.handle")(
      function* (key) {
        const webhook = yield* store.get(key);
        if (webhook === null) {
          return HttpServerResponse.empty({ status: 410 });
        }
        return yield* accept(webhook, yield* HttpServerRequest.toWeb(yield* HttpServerRequest.HttpServerRequest));
      },
      (handled) =>
        Effect.catchTag(
          handled,
          [
            "RequestParseError",
            "RouteNotFound",
            "InternalError",
            "McpUnreachable",
            "McpSignInNeeded",
            "McpProtocolBroken",
            "McpRefused",
            "McpUnsupported",
            "McpStoreFailed",
          ],
          (error) =>
            Effect.as(
              Effect.logWarning("A delivery of events was not taken", { error }),
              HttpServerResponse.empty({ status: 503 }),
            ),
        ),
    ),
  };
};
