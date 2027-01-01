import { connect, createServer } from "node:net";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, layer } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import { freePort } from "../../test/support/localServer.ts";
import { listen } from "./NodeClusterIngress.ts";

const host = "127.0.0.1";

const exchange = (port: number, message: Buffer) =>
  Effect.callback<Buffer, Error>((resume) => {
    const socket = connect(port, host);
    const received: Buffer[] = [];
    socket.on("data", (bytes: Buffer) => received.push(bytes));
    socket.on("error", (error) => resume(Effect.fail(error)));
    socket.once("close", () => resume(Effect.succeed(Buffer.concat(received))));
    socket.end(message);
    return Effect.sync(() => {
      socket.destroy();
    });
  });

layer(NodeServices.layer, { excludeTestServices: true })((it) => {
  it.effect("looks up each connection anew and carries bytes both ways even after the caller ends its write", () =>
    Effect.gen(function* () {
      const port = yield* freePort;
      const directory = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
      const path =
        process.platform === "linux"
          ? `\0loft-test-${port}`
          : process.platform === "win32"
            ? `\\\\.\\pipe\\loft-${port}`
            : `${directory}/active`;
      const active = createServer({ allowHalfOpen: true }, (socket) => {
        const bytes: Buffer[] = [];
        socket.on("data", (chunk: Buffer) => bytes.push(chunk));
        socket.on("end", () => socket.end(Buffer.concat(bytes).toReversed()));
      });
      yield* Effect.acquireRelease(
        Effect.callback<void, Error>((resume) => {
          active.on("error", (error) => resume(Effect.fail(error)));
          active.listen(path, () => resume(Effect.void));
        }),
        () => Effect.sync(() => active.close()),
      );

      let target: string | undefined;
      yield* listen(
        host,
        port,
        Effect.sync(() => target),
      );
      expect(yield* exchange(port, Buffer.alloc(0))).toHaveLength(0);
      target = `${path}-missing`;
      expect(yield* exchange(port, Buffer.alloc(0))).toHaveLength(0);
      target = path;
      const request = Buffer.from([0, 255, 17, 128]);
      expect(yield* exchange(port, request)).toEqual(Buffer.from([128, 17, 255, 0]));
    }),
  );

  it.effect("interrupts a pending lookup, closes its caller and releases the port", () =>
    Effect.gen(function* () {
      const port = yield* freePort;
      const looking = yield* Deferred.make<void>();
      const stopped = yield* Deferred.make<void>();
      const closed = yield* Deferred.make<void>();
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* listen(
            host,
            port,
            Deferred.succeed(looking, undefined).pipe(
              Effect.andThen(Effect.never),
              Effect.onInterrupt(() => Deferred.succeed(stopped, undefined)),
            ),
          );
          const socket = connect(port, host);
          socket.on("error", (error) => Deferred.doneUnsafe(closed, Effect.die(error)));
          socket.once("close", () => Deferred.doneUnsafe(closed, Effect.void));
          yield* Deferred.await(looking);
        }),
      );
      expect(yield* Deferred.isDone(stopped)).toBe(true);
      yield* Deferred.await(closed);
      yield* listen(host, port, Effect.undefined);
    }),
  );

  it.effect("reports an occupied port", () =>
    Effect.gen(function* () {
      const port = yield* freePort;
      yield* listen(host, port, Effect.undefined);
      expect(yield* Effect.flip(listen(host, port, Effect.undefined))).toMatchObject({ code: "EADDRINUSE" });
    }),
  );
});
