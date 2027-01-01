import * as NodeSocket from "@effect/platform-node/NodeSocket";
import * as NodeSocketServer from "@effect/platform-node/NodeSocketServer";
import * as Effect from "effect/Effect";
import type * as Socket from "effect/socket/Socket";

// Each writer ends with its input. Keep both readers until the reply has gone back.
const copy = Effect.fnUntraced(function* (from: Socket.Reader, to: Socket.Socket) {
  const { writeAll } = yield* to.writer;
  yield* Effect.forever(Effect.flatMap(from.pull, writeAll)).pipe(
    Effect.catchTag("SocketError", (error) =>
      error.reason._tag === "SocketCloseError" && error.reason.code === 1000 ? Effect.void : Effect.fail(error),
    ),
  );
}, Effect.scoped);

export const listen = Effect.fn("ClusterIngress.listen")(function* (
  host: string,
  port: number,
  resolve: Effect.Effect<string | undefined>,
) {
  const server = yield* NodeSocketServer.make({ host, port, allowHalfOpen: true });
  const forward = Effect.fnUntraced(
    function* (client: Socket.Socket) {
      const request = yield* client.reader;
      const path = yield* resolve;
      if (path === undefined) {
        return;
      }

      const owner = yield* NodeSocket.makeNet({ path, allowHalfOpen: true });
      const response = yield* owner.reader;
      yield* Effect.all([copy(request, owner), copy(response, client)], { concurrency: "unbounded" });
    },
    Effect.scoped,
    Effect.ignore(),
  );

  yield* Effect.forkScoped(server.run(forward));
});

/** A shard can move while a process is suspended. Linux holds this abstract address until close or process death. */
export const fence = (path: string) => NodeSocketServer.make({ path, exclusive: true }).pipe(Effect.asVoid);
