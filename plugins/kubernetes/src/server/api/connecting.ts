import * as NodeHttpClient from "@effect/platform-node/NodeHttpClient";
import * as NodeSocket from "@effect/platform-node/NodeSocket";
import { connectionOver, HostClosed } from "@loft/plugin/server/PortConnection";
import type { HostPort, PortConnection } from "@loft/plugin/server/PortConnection";
import { makePortSockets } from "@loft/utils/adapters/NodePortSocket";
import { tlsOver } from "@loft/utils/adapters/NodeTlsOver";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FiberSet from "effect/FiberSet";
import * as Result from "effect/Result";
import type * as Scope from "effect/Scope";
import * as NetAddress from "effect/net/NetAddress";

import type { Cluster } from "../../Cluster.ts";
import { notOverTls, refusal } from "./refusal.ts";

const HTTPS = 443;
const PATIENCE = Duration.seconds(15);

/** Gets to a host and a port: from here, or from somewhere else. */
export type Way = (to: HostPort) => Effect.Effect<PortConnection, HostClosed, Scope.Scope>;

export const directly: Way = ({ host, port }) =>
  NodeSocket.makeNet({ host, port, noDelay: true, allowHalfOpen: true }).pipe(
    Effect.flatMap(connectionOver),
    Effect.catchTag("SocketError", () => Effect.fail(new HostClosed({ detail: `${host}:${port} does not answer` }))),
  );

export const hostOf = (address: string): HostPort => {
  const { hostname, port } = new URL(address);
  return { host: hostname.replace(/^\[|\]$/g, ""), port: port === "" ? HTTPS : Number(port) };
};

/**
 * Connects to the API of a cluster, for as long as the scope is open. Whichever way it goes, TLS is between Loft and the
 * cluster, and checked here.
 */
export const makeConnecting = Effect.fn("makeConnecting")(function* (
  { address, ca, serverName }: Pick<Cluster, "address" | "ca" | "serverName">,
  way: Way,
) {
  const socketOf = yield* makePortSockets();
  const run = yield* FiberSet.makeRuntime();
  const to = hostOf(address);
  // TLS has no names that are addresses, and checks these by `host`.
  const isNamed = Result.isFailure(NetAddress.ipFromString(to.host));
  const servername = serverName ?? (isNamed ? to.host : undefined);

  const connect = Effect.gen(function* () {
    const under = yield* socketOf(way(to));
    return yield* tlsOver(under, {
      ALPNProtocols: ["http/1.1"],
      // Or `NODE_TLS_REJECT_UNAUTHORIZED` would switch it off here too.
      rejectUnauthorized: true,
      host: to.host,
      ...(servername === undefined ? {} : { servername }),
      ...(ca === null ? {} : { ca }),
    });
  }).pipe(
    Effect.timeoutOrElse({
      duration: PATIENCE,
      orElse: () => Effect.fail(refusal("Unreachable", `${to.host}:${to.port} does not answer`)),
    }),
    Effect.catchTags({
      HostClosed: ({ detail }) => Effect.fail(refusal("Unreachable", detail)),
      TlsFailed: (error) => Effect.fail(notOverTls(error)),
    }),
  );

  const dispatcher = yield* NodeHttpClient.makeDispatcherOptions({
    connect: (_to, done) => {
      run(connect).addObserver((exit) => {
        if (Exit.isSuccess(exit)) {
          done(null, exit.value);
        } else {
          const [reason] = exit.cause.reasons;
          done(reason?._tag === "Fail" ? reason.error : refusal("Unreachable", "the connection was closed"), null);
        }
      });
    },
  });
  const http = yield* Effect.provideService(NodeHttpClient.makeUndici, NodeHttpClient.Dispatcher, dispatcher);

  return { http, connect };
});
export type Connecting = Effect.Success<ReturnType<typeof makeConnecting>>;
