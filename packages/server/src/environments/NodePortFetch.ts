import { connect as connectOverTls } from "node:tls";
import Undici from "@effect/platform-node/Undici";
import type { EnvironmentUnavailable } from "@loft/domain/Environment";
import { isAddress } from "@loft/domain/networks";
import { makePortSockets } from "@loft/utils/adapters/NodePortSocket";
import type { PortClosed, PortConnection } from "@loft/plugin/server/PortConnection";
import * as Effect from "effect/Effect";
import * as FiberSet from "effect/FiberSet";
import type * as Scope from "effect/Scope";

const HTTPS = 443;

type Connect = (port: number) => Effect.Effect<PortConnection, PortClosed | EnvironmentUnavailable, Scope.Scope>;

/**
 * A `fetch` over TLS to ports that somebody else connects to, whatever certificate there is: only for where the way there
 * proves already who answers, as on the loopback of an environment. It leads nowhere else, whatever host an address has.
 */
export const makePortFetch = Effect.fnUntraced(function* (connect: Connect) {
  const socketOf = yield* makePortSockets();
  const run = yield* FiberSet.makeRuntime();
  const agent = yield* Effect.acquireRelease(
    Effect.sync(
      () =>
        new Undici.Agent({
          // How long an answer may take is said for each request, and a stream of events is silent for as long as it likes.
          headersTimeout: 0,
          bodyTimeout: 0,
          connect: ({ hostname, port }, done) => {
            run(
              Effect.match(socketOf(connect(port === "" ? HTTPS : Number(port))), {
                onFailure: (error) => {
                  done(error, null);
                },
                onSuccess: (under) => {
                  const socket = connectOverTls({
                    socket: under,
                    rejectUnauthorized: false,
                    ALPNProtocols: ["http/1.1"],
                    ...(isAddress(hostname) ? {} : { servername: hostname }),
                  });
                  // Of what comes later the client hears from the socket.
                  let isTold = false;
                  const failed = (error: Error) => {
                    if (!isTold) {
                      isTold = true;
                      done(error, null);
                    }
                  };
                  socket.once("secureConnect", () => {
                    isTold = true;
                    done(null, socket);
                  });
                  socket.on("error", failed);
                  socket.once("close", () => {
                    under.destroy();
                    failed(new Error("The connection was closed"));
                  });
                  under.once("close", () => {
                    socket.destroy();
                  });
                  // It has no handle of the system, and TLS takes such a socket for one that is still to connect.
                  under.emit("connect");
                },
              }),
            );
          },
        }),
    ),
    (made) => Effect.promise(() => made.destroy()),
  );
  const fetchThere = (url: string | URL, init: RequestInit = {}): Promise<Response> => {
    const { method = "GET", headers, body, redirect = "follow", signal } = init;
    const sent = typeof body === "string" || body instanceof Uint8Array ? body : undefined;
    return Undici.fetch(url, {
      dispatcher: agent,
      method,
      headers: [...new Headers(headers)],
      redirect,
      ...(sent === undefined ? {} : { body: sent }),
      ...(signal instanceof AbortSignal ? { signal } : {}),
    }).then(
      // Others compare with the global `Response`, which is another class than undici's.
      (answer) =>
        new Response(answer.body, {
          status: answer.status,
          statusText: answer.statusText,
          headers: [...answer.headers],
        }),
    );
  };
  return { fetch: fetchThere };
});
