import * as NodeWS from "@effect/platform-node/NodeWS";
import type { Host } from "@loft/plugin-coding/contract/Adapters";
import * as JsonText from "@loft/utils/JsonText";
import * as UrlPath from "@loft/utils/UrlPath";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Socket from "effect/socket/Socket";

const PROTOCOL = "actioncable-v1-json";
/** GitLab sends a sign of life every three seconds. */
const SILENT = "30 seconds";

const Frame = Schema.Union([
  Schema.Struct({ type: Schema.Literals(["welcome", "ping"]) }),
  Schema.Struct({
    type: Schema.Literals(["confirm_subscription", "reject_subscription"]),
    identifier: Schema.String,
  }),
  Schema.Struct({ type: Schema.Literal("disconnect"), reason: Schema.optionalKey(Schema.NullOr(Schema.String)) }),
  Schema.Struct({
    type: Schema.Literal("message").pipe(Schema.withDecodingDefaultKey(Effect.succeed("message" as const))),
    identifier: Schema.String,
    message: Schema.Unknown,
  }),
]);
export type Frame = typeof Frame.Type;
const decodeFrame = Schema.decodeUnknownOption(Schema.fromJsonString(Frame));

/** The server, something before it, or the token does not allow it, and trying again soon changes nothing. */
export class CableRefused extends Schema.TaggedError<CableRefused>()("CableRefused", { detail: Schema.String }) {}
/** It broke off, or was never there. */
export class CableBroken extends Schema.TaggedError<CableBroken>()("CableBroken", { detail: Schema.String }) {}

const problemOf = ({ reason, message }: Socket.SocketError) =>
  reason._tag === "SocketOpenError" && reason.status !== undefined && reason.status < 500
    ? new CableRefused({ detail: message })
    : new CableBroken({ detail: message });

/** The socket by which GitLab's own pages hear of changes, for as long as the scope is there. */
export const openCable = Effect.fnUntraced(
  function* ({ address, token }: Host) {
    const socket = yield* Socket.makeWebSocket(UrlPath.make`${UrlPath.raw(address.replace(/^http/, "ws"))}/-/cable`, {
      openTimeout: "15 seconds",
      protocols: PROTOCOL,
      // It takes only those from its own pages.
      headers: { authorization: `Bearer ${Redacted.value(token)}`, origin: new URL(address).origin },
    });
    const pull = yield* Socket.readerString(socket);
    const { write } = yield* socket.writer;
    const tell = (command: "subscribe" | "unsubscribe") => (identifier: string) =>
      Effect.catchTag(write(JsonText.of({ command, identifier })), "SocketError", (error) =>
        Effect.fail(problemOf(error)),
      );

    return {
      /** The next ones. */
      frames: pull.pipe(
        Effect.timeout(SILENT),
        Effect.map((texts) => texts.flatMap((text) => Option.toArray(decodeFrame(text)))),
        Effect.catchTags({
          SocketError: (error) => Effect.fail(problemOf(error)),
          TimeoutError: () => new CableBroken({ detail: "Nothing was heard for too long" }),
        }),
      ),
      subscribe: tell("subscribe"),
      unsubscribe: tell("unsubscribe"),
    };
  },
  Effect.catchTag("SocketError", (error) => Effect.fail(problemOf(error))),
  // oxlint-disable-next-line effecttsgo/unstable-api-usage -- Node's own doesn't say with which status it was refused.
  Effect.provide(NodeWS.layerWebSocketConstructor),
);
