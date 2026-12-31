import type { ExitEncoded, FromServerEncoded } from "effect/rpc/RpcMessage";
import type { Protocol } from "effect/rpc/RpcClient";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { log } from "#/telemetry/log.ts";
import { outbox } from "#/telemetry/outbox.ts";

/** What tells of the app is not told of, or each report would be about the last one. */
const isAboutUs = (tag: string): boolean => tag.startsWith("diagnostics.");

interface Asked {
  readonly tag: string;
  readonly traceId: string | undefined;
  readonly spanId: string | undefined;
  readonly at: number;
}

const keyOf = (clientId: number, id: string | number): string => `${clientId}/${id}`;

const failureOf = (exit: ExitEncoded<unknown, unknown>) =>
  exit._tag === "Success" ? undefined : exit.cause.find(({ _tag }) => _tag !== "Interrupt");

/**
 * Watches what is asked over a connection: a request that fails is logged with the reason, and the server gets the
 * beginning of each trace. It stands under all requests, also those of plugins, however these are made.
 */
export const watched = (protocol: Protocol["Service"], plugin?: string): Protocol["Service"] => {
  const asked = new Map<string, Asked>();

  const hear = (clientId: number, message: FromServerEncoded) => {
    if (message._tag !== "Exit") {
      return;
    }
    const key = keyOf(clientId, message.requestId);
    const request = asked.get(key);
    asked.delete(key);
    if (request === undefined) {
      return;
    }
    const { tag, traceId, spanId, at } = request;
    const failure = failureOf(message.exit);
    if (failure?._tag === "Fail") {
      // The server can say no, and the person is told why.
      log.info("A request was refused", { request: tag, plugin, error: failure.error });
    } else if (failure !== undefined) {
      log.error("A request broke in the server", { request: tag, plugin });
    }
    if (traceId !== undefined && spanId !== undefined) {
      outbox.span({
        traceId,
        spanId,
        request: tag,
        at,
        milliseconds: Math.max(0, Date.now() - at),
        failed: failure !== undefined,
      });
    }
  };

  return {
    ...protocol,
    run: (clientId, take) =>
      protocol.run(clientId, (message) => {
        hear(clientId, message);
        // Its connection is gone, and with it all that was asked, or what is named.
        if (message._tag === "ClientProtocolError") {
          if (message.requestIds === undefined) {
            asked.clear();
          }
          message.requestIds?.forEach((id) => {
            asked.delete(keyOf(clientId, id));
          });
        }
        return take(message);
      }),
    send: (clientId, message, transferables) =>
      Effect.flatMap(Clock.currentTimeMillis, (at) => {
        if (message._tag === "Request" && !isAboutUs(message.tag)) {
          const { tag, traceId, spanId } = message;
          asked.set(keyOf(clientId, message.id), { tag, traceId, spanId, at });
        } else if (message._tag === "Interrupt") {
          asked.delete(keyOf(clientId, message.requestId));
        }
        return protocol.send(clientId, message, transferables);
      }),
  };
};
