import * as NodeSocket from "@effect/platform-node/NodeSocket";
import type { PortConnection } from "@loft/plugin/server/PortConnection";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Socket from "effect/socket/Socket";

import { ApertureProblem } from "../../Browser.ts";
import type { SessionRoutes } from "../session.ts";
import { serveSocks } from "./socks.ts";
import type { NotConnected } from "./socks.ts";
import { serveYamux } from "./yamux.ts";

const PROTOCOL = "aperture-tunnel.v1";

/** What the handshake was answered with, if it was not taken. */
const statusOf = ({ reason }: Socket.SocketError) => (reason._tag === "SocketOpenError" ? reason.status : undefined);

const problemOf = (error: Socket.SocketError): ApertureProblem => {
  const status = statusOf(error);
  return status === 403 || status === 404
    ? new ApertureProblem({
        reason: { _tag: "Forbidden" },
        detail: "Browsers of this Aperture cannot reach environments: its sessions are without the feature “tunnel”",
      })
    : new ApertureProblem({
        reason: { _tag: "Unavailable" },
        detail: `The tunnel to the browser broke off: ${error.message}`,
      });
};

/**
 * Is the end of a session's tunnel, for as long as the session takes it: what its rules send `via: local` is asked of
 * `dial`. A session has one tunnel, and a new one takes the place of the last.
 */
export const attachTunnel = Effect.fn("attachTunnel")(
  function* <R>(
    { url, token }: SessionRoutes,
    dial: (host: string, port: number) => Effect.Effect<PortConnection, NotConnected, R>,
    onAttached: Effect.Effect<unknown> = Effect.void,
  ) {
    const socket = yield* Socket.makeWebSocket(`${url.replace(/^http/, "ws")}/tunnel`, {
      protocols: PROTOCOL,
      headers: { authorization: `Bearer ${Redacted.value(token)}` },
    });
    return yield* serveYamux(socket, serveSocks(dial), onAttached);
  },
  Effect.catchTags({
    SocketError: (error) => Effect.fail(problemOf(error)),
    YamuxBroken: ({ detail }) => Effect.fail(new ApertureProblem({ reason: { _tag: "Unavailable" }, detail })),
  }),
  Effect.provide(NodeSocket.layerWebSocketConstructor),
);
