import * as NodeSocket from "@effect/platform-node/NodeSocket";
import { connectionOver, HostClosed } from "@loft/plugin/server/PortConnection";
import type { HostPort } from "@loft/plugin/server/PortConnection";
import * as Effect from "effect/Effect";

/** What programs listen on that are only for this machine. Some take one of both alone. */
const LOOPBACK = ["127.0.0.1", "::1"];
const PATIENCE = "5 seconds";

const connectTo = Effect.fnUntraced(function* (host: string, port: number) {
  const socket = yield* NodeSocket.makeNet({
    host,
    port,
    noDelay: true,
    // The other side may have said all, and still take what comes.
    allowHalfOpen: true,
    openTimeout: PATIENCE,
  });
  return yield* connectionOver(socket);
});

export const noAnswer = ({ host, port }: HostPort) => new HostClosed({ detail: `${host}:${port} does not answer` });

/** Connects to another host from the machine that the server runs on, until the scope closes. */
export const reachLocally = Effect.fn("reachLocally")((to: HostPort) =>
  Effect.catchTag(connectTo(to.host, to.port), "SocketError", () => noAnswer(to)),
);

/** Connects to a port of the machine that the server runs on, until the scope closes. */
export const connectLocally = Effect.fn("connectLocally")((port: number) =>
  Effect.firstSuccessOf(LOOPBACK.map((host) => connectTo(host, port))),
);
