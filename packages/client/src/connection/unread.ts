import * as Effect from "effect/Effect";
import type { Protocol } from "effect/rpc/RpcClient";
import type { FromServerEncoded } from "effect/rpc/RpcMessage";
import * as Schema from "effect/Schema";

/** What the library's server says to a request that it does not know. */
const UNKNOWN = "Unknown request tag";
const isUnknown = (message: FromServerEncoded) =>
  message._tag === "Exit" &&
  message.exit._tag === "Failure" &&
  message.exit.cause.some(
    (reason) => reason._tag === "Die" && typeof reason.defect === "string" && reason.defect.startsWith(UNKNOWN),
  );

/**
 * Tells of each request that the server does not know, and of each answer and event that this page cannot read, as the
 * server has another version. It stands under all requests, also those of plugins, however these are made. For who has
 * asked, it is broken all the same.
 */
export const tellingUnread = (protocol: Protocol["Service"], tell: () => void): Protocol["Service"] => ({
  ...protocol,
  run: (clientId, take) =>
    protocol.run(clientId, (message) => {
      if (isUnknown(message)) {
        tell();
      }
      return take(message);
    }),
  codecFor: (schema) =>
    Schema.catchDecoding<ReturnType<typeof protocol.codecFor<typeof schema>>>((issue) =>
      Effect.andThen(Effect.sync(tell), Effect.fail(issue)),
    )(protocol.codecFor(schema)),
});
