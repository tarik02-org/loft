import type * as Effect from "effect/Effect";
import type * as Redacted from "effect/Redacted";
import type * as Stream from "effect/Stream";

import type { JsonObject } from "./McpContent.ts";
import type { McpError } from "./McpError.ts";

type McpDelivery = "Poll" | "Push" | "Webhook";

export interface McpEventType {
  readonly name: string;
  readonly description: string;
  readonly deliveries: ReadonlyArray<McpDelivery>;
  /** What `arguments` of a subscription may be. */
  readonly inputSchema: JsonObject;
}

export interface McpEvent {
  /** The same if the event comes twice, as it may after a restart. */
  readonly id: string;
  readonly name: string;
  /** In ISO 8601, as the server says. */
  readonly at: string;
  readonly data: JsonObject;
}

export type McpEventItem =
  /** The server took the subscription: what happens from here on is told. */
  | { readonly _tag: "Started" }
  | { readonly _tag: "Event"; readonly event: McpEvent }
  /** All events before this one are behind the cursor. Store it once they are dealt with, and go on from it later. */
  | { readonly _tag: "Position"; readonly cursor: string }
  /** Events may have been missed about here. */
  | { readonly _tag: "Gap" };

interface McpSubscribeOptions {
  readonly name: string;
  readonly arguments?: JsonObject;
  /** From the last `Position`; without it, from now. */
  readonly cursor?: string;
  /** Without it, push, and poll where push does not work. */
  readonly delivery?: "Poll" | "Push";
}

export interface McpWebhookTarget {
  readonly name: string;
  readonly arguments: JsonObject;
  readonly url: string;
}

interface McpWebhookGrant {
  readonly id: string;
  /** In milliseconds since the epoch; none if it does not end. */
  readonly refreshBefore: number | null;
  readonly cursor: string | null;
  readonly hasGap: boolean;
}

export interface McpEvents {
  /** Events are new in the protocol of 2026-07-28; without them, all here fails with `McpUnsupported`. */
  readonly isSupported: boolean;
  readonly types: Effect.Effect<ReadonlyArray<McpEventType>, McpError>;
  /** Goes on through failures of the network, and fails when the server ends the subscription. */
  readonly subscribe: (options: McpSubscribeOptions) => Stream.Stream<McpEventItem, McpError>;
  /** Subscribes, or refreshes the same subscription. `makeWebhooks` calls this and remembers what it must. */
  readonly subscribeWebhook: (
    target: McpWebhookTarget,
    options: { readonly secret: Redacted.Redacted; readonly cursor: string | null },
  ) => Effect.Effect<McpWebhookGrant, McpError>;
  readonly unsubscribeWebhook: (target: McpWebhookTarget) => Effect.Effect<void, McpError>;
}
