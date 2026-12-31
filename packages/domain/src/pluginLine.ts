import * as Effect from "effect/Effect";
import type { Protocol } from "effect/rpc/RpcClient";
import { RpcClientDefect, RpcClientError } from "effect/rpc/RpcClientError";
import type { FromServerEncoded, ResponseExitEncoded } from "effect/rpc/RpcMessage";

import { PluginId } from "./Plugin.ts";

// A page has one connection for what it asks Loft and all plugins. The name of a plugin's request has the plugin before
// it there: `automation/list`. No request of Loft itself has a slash in its name.

const BEHIND = "/";

/** Whose a request over the connection is, and what the plugin itself calls it; nothing for one of Loft. */
export const ofPlugin = (tag: string): { readonly plugin: PluginId; readonly tag: string } | undefined => {
  const at = tag.indexOf(BEHIND);
  return at < 0 ? undefined : { plugin: PluginId.make(tag.slice(0, at)), tag: tag.slice(at + BEHIND.length) };
};

const STOPPED = "The plugin was stopped before it answered";

/** What a request is told whose plugin has stopped. */
export const stoppedExit = (requestId: string | number): ResponseExitEncoded => ({
  _tag: "Exit",
  requestId,
  exit: { _tag: "Failure", cause: [{ _tag: "Die", defect: STOPPED }] },
});
const isStopped = (message: FromServerEncoded): message is ResponseExitEncoded =>
  message._tag === "Exit" &&
  message.exit._tag === "Failure" &&
  message.exit.cause.some((reason) => reason._tag === "Die" && reason.defect === STOPPED);

const LOST = new RpcClientError({ reason: new RpcClientDefect({ message: STOPPED, cause: undefined }) });

/** The part of the connection that is a plugin's. For its half here, one that stops is a connection that is lost. */
export const pluginLine = (connection: Protocol["Service"], plugin: PluginId): Protocol["Service"] => ({
  ...connection,
  run: (clientId, take) =>
    connection.run(clientId, (message) =>
      take(
        isStopped(message) ? { _tag: "ClientProtocolError", error: LOST, requestIds: [message.requestId] } : message,
      ),
    ),
  send: (clientId, message, transferables) =>
    Effect.suspend(() =>
      connection.send(
        clientId,
        message._tag === "Request" ? { ...message, tag: `${plugin}${BEHIND}${message.tag}` } : message,
        transferables,
      ),
    ),
});
