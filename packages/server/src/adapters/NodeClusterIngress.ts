import { createServer, Socket } from "node:net";
import * as Effect from "effect/Effect";
import * as FiberSet from "effect/FiberSet";
import type * as Scope from "effect/Scope";

export const listen = Effect.fn("NodeClusterIngress.listen")(function* (
  host: string,
  port: number,
  resolve: Effect.Effect<string | undefined>,
): Effect.fn.Return<void, Error, Scope.Scope> {
  const run = yield* FiberSet.makeRuntime();
  const sockets = new Set<Socket>();
  const keep = (socket: Socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
  };

  const server = createServer({ allowHalfOpen: true }, (client) => {
    keep(client);
    let target: Socket | undefined;
    const close = () => {
      client.destroy();
      target?.destroy();
    };
    client.on("error", close);

    const lookup = run(
      resolve.pipe(
        Effect.map((path) => {
          if (client.destroyed || path === undefined) {
            close();
            return;
          }

          target = new Socket({ allowHalfOpen: true });
          keep(target);
          target.on("error", close);
          target.connect({ path });
          client.pipe(target);
          target.pipe(client);
        }),
        Effect.onError(() => Effect.sync(close)),
      ),
    );
    client.once("close", () => lookup.interruptUnsafe());
  });

  yield* Effect.acquireRelease(
    Effect.callback<void, Error>((resume) => {
      server.on("error", (error) => resume(Effect.fail(error)));
      try {
        server.listen(port, host, () => resume(Effect.void));
      } catch (error) {
        resume(error instanceof Error ? Effect.fail(error) : Effect.die(error));
      }
    }),
    () =>
      Effect.callback<void>((resume) => {
        server.close(() => resume(Effect.void));
        for (const socket of sockets) {
          socket.destroy();
        }
      }),
  );
});
