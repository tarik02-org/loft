import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as SocketServer from "effect/socket/SocketServer";

import { makeServer, transportWith } from "../../src/cluster/transport.ts";

/** Close the current peer sockets. The next connection can carry a resumed session. */
export const makeDropConnection = Effect.gen(function* () {
  let dropped = yield* Deferred.make<void>();
  const transport = transportWith((address, credentials) =>
    Effect.map(makeServer(address, credentials), (server) =>
      SocketServer.SocketServer.of({
        address: server.address,
        run: (handle) =>
          server.run((socket) => {
            const connection = dropped;
            return Effect.raceFirst(handle(socket), Deferred.await(connection));
          }),
      }),
    ),
  );

  const drop = Effect.gen(function* () {
    const connection = dropped;
    dropped = yield* Deferred.make<void>();
    yield* Deferred.succeed(connection, undefined);
  });

  return { transport, drop };
});
