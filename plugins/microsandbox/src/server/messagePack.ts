import { decode, encode } from "@msgpack/msgpack";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as RpcSerialization from "effect/rpc/RpcSerialization";

/** Effect's own messages as MessagePack, a message to a frame. What is JSON in them stays so, and bytes are bytes. */
export const layerMessagePack = Layer.succeed(
  RpcSerialization.RpcSerialization,
  RpcSerialization.RpcSerialization.of({
    contentType: "application/msgpack",
    includesFraming: false,
    codecFor: Schema.toCodecJson,
    makeUnsafe: () => ({
      decode: (frame) => (typeof frame === "string" ? [] : [decode(frame)]),
      encode: (message) => encode(message, { ignoreUndefined: true }),
    }),
  }),
);
