import type { Client } from "@modelcontextprotocol/client";
import type { EventDescriptor, EventOccurrence, EventsClientExtension } from "@modelcontextprotocol/client/ext/events";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import type { JsonObject } from "./McpContent.ts";
import { McpProtocolBroken } from "./McpError.ts";
import type { McpError } from "./McpError.ts";
import type { McpEvent, McpEventItem, McpEventType, McpEvents, McpWebhookTarget } from "./McpEvents.ts";
import type { McpLimits } from "./McpLimits.ts";
import { paramHeaders } from "./paramHeaders.ts";
import { asJsonObject, fromSdk, readSdk, toSdk } from "./sdk.ts";
import { cleanText, isPlain } from "./untrusted.ts";

const DELIVERIES = { poll: "Poll", push: "Push", webhook: "Webhook" } as const;

const SubscribeResult = Schema.toStandardSchemaV1(
  Schema.Struct({
    id: Schema.NonEmptyString,
    refreshBefore: Schema.NullOr(Schema.String),
    cursor: Schema.optionalKey(Schema.NullOr(Schema.String)),
    truncated: Schema.optionalKey(Schema.Boolean),
  }),
);
const UnsubscribeResult = Schema.toStandardSchemaV1(Schema.Struct({}));

/** The server wants headers that repeat some arguments, by a schema that is newer than the one we know. */
const HEADER_MISMATCH = -32_020;

export const eventOf = (event: EventOccurrence): McpEvent => ({
  id: event.eventId,
  name: event.name,
  at: event.timestamp,
  data: asJsonObject(event.data),
});

const typeOf = (descriptor: EventDescriptor): McpEventType => ({
  name: descriptor.name,
  description: cleanText(descriptor.description ?? ""),
  deliveries: descriptor.delivery.map((mode) => DELIVERIES[mode]),
  inputSchema: asJsonObject(descriptor.inputSchema),
});

export const makeEvents = (client: Client, extension: EventsClientExtension, limits: McpLimits): McpEvents => {
  const schemas = new Map<string, JsonObject>();

  const list = fromSdk(() => extension.list()).pipe(
    Effect.flatMap(({ events }) => readSdk(() => events.filter(({ name }) => isPlain(name)).map(typeOf))),
    Effect.tap((types) =>
      Effect.sync(() => {
        schemas.clear();
        for (const type of types) {
          schemas.set(type.name, type.inputSchema);
        }
      }),
    ),
  );

  /** The extension subscribes webhooks only for as long as this process lives, so these requests are made without it. */
  const request = Effect.fnUntraced(function* <S extends Parameters<Client["request"]>[1]>(
    method: string,
    target: McpWebhookTarget,
    params: JsonObject,
    schema: S,
  ) {
    const send = fromSdk((signal) =>
      client.request({ method, params: { name: target.name, arguments: target.arguments, ...params } }, schema, {
        signal,
        timeout: limits.answerMs,
        headers: paramHeaders(schemas.get(target.name) ?? {}, target.arguments),
      }),
    );
    if (!schemas.has(target.name)) {
      yield* list;
    }
    return yield* Effect.catchIf(
      send,
      (error) => error._tag === "McpRefused" && error.code === HEADER_MISMATCH,
      () => Effect.andThen(list, send),
    );
  });

  return {
    get isSupported() {
      return extension.supported;
    },
    types: list,
    subscribe: (options) =>
      Stream.callback<McpEventItem, McpError>(
        Effect.fnUntraced(function* (queue) {
          const run = toSdk(yield* Effect.context());
          const subscription = yield* Effect.acquireRelease(
            fromSdk(() =>
              extension.subscribe({
                name: options.name,
                ...(options.arguments === undefined ? {} : { arguments: { ...options.arguments } }),
                ...(options.cursor === undefined ? {} : { cursor: options.cursor }),
                ...(options.delivery === undefined ? {} : { delivery: options.delivery === "Poll" ? "poll" : "push" }),
                onGap: () => void run(Queue.offer(queue, { _tag: "Gap" })).catch(() => {}),
              }),
            ),
            (open) => Effect.promise(() => open.cancel().catch(() => {})),
          );
          yield* Queue.offer(queue, { _tag: "Started" });
          const events = subscription[Symbol.asyncIterator]();
          let position = options.cursor ?? null;
          for (;;) {
            // To ask for the next event says that the last one was taken, which moves the cursor at once.
            const next = events.next();
            if (subscription.cursor !== null && subscription.cursor !== position) {
              position = subscription.cursor;
              yield* Queue.offer(queue, { _tag: "Position", cursor: position });
            }
            const { done, value } = yield* fromSdk(() => next);
            if (done === true) {
              return yield* Queue.end(queue);
            }
            yield* Queue.offer(queue, { _tag: "Event", event: yield* readSdk(() => eventOf(value)) });
          }
        }),
      ),
    subscribeWebhook: Effect.fn("McpEvents.subscribeWebhook")(function* (target, { secret, cursor }) {
      const result = yield* request(
        "events/subscribe",
        target,
        { cursor, delivery: { mode: "webhook", url: target.url, secret: Redacted.value(secret) } },
        SubscribeResult,
      );
      const refreshBefore = result.refreshBefore === null ? null : Date.parse(result.refreshBefore);
      if (Number.isNaN(refreshBefore)) {
        return yield* new McpProtocolBroken({ reason: "Invalid", detail: "a grant ends at no date" });
      }
      return {
        id: result.id,
        refreshBefore,
        cursor: result.cursor ?? null,
        hasGap: result.truncated === true,
      };
    }),
    unsubscribeWebhook: (target) =>
      Effect.asVoid(request("events/unsubscribe", target, { delivery: { url: target.url } }, UnsubscribeResult)),
  };
};
