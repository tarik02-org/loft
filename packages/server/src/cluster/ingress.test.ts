import * as NodeSocket from "@effect/platform-node/NodeSocket";
import * as NodeSocketServer from "@effect/platform-node/NodeSocketServer";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, layer } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Logger from "effect/Logger";
import * as Scope from "effect/Scope";
import * as Socket from "effect/socket/Socket";

import { freePort } from "../../test/support/localServer.ts";
import { fence, listen } from "./ingress.ts";

const host = "127.0.0.1";

const receive = Effect.fnUntraced(function* (pull: Effect.Success<ReturnType<typeof Socket.readerBytes>>) {
  const received: Uint8Array[] = [];
  yield* Effect.forever(Effect.map(pull, (chunk) => received.push(...chunk))).pipe(
    Effect.catchTag("SocketError", (error) =>
      error.reason._tag === "SocketCloseError" && error.reason.code === 1000 ? Effect.void : Effect.fail(error),
    ),
  );
  return Buffer.concat(received);
});

const exchange = Effect.fnUntraced(function* (port: number, message: Buffer) {
  const socket = yield* NodeSocket.makeNet({ host, port, allowHalfOpen: true });
  const pull = yield* Socket.readerBytes(socket);
  yield* Effect.scoped(Effect.flatMap(socket.writer, ({ write }) => write(message)));
  return yield* receive(pull);
}, Effect.scoped);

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
      const active = yield* NodeSocketServer.make({ path, allowHalfOpen: true });
      yield* active
        .run((socket) =>
          Effect.gen(function* () {
            const bytes = yield* receive(yield* Socket.readerBytes(socket));
            yield* (yield* socket.writer).write(bytes.toReversed());
          }).pipe(Effect.scoped),
        )
        .pipe(Effect.forkScoped);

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

  it.effect("reports a failed owner lookup with its cause, not as a handoff", () => {
    const failure = new Cause.TimeoutError();
    const failures: unknown[] = [];
    const logger = Logger.make(({ cause }) => failures.push(Cause.squash(cause)));
    return Effect.gen(function* () {
      const port = yield* freePort;
      yield* listen(host, port, Effect.fail(failure));
      expect(yield* exchange(port, Buffer.alloc(0))).toHaveLength(0);
      expect(failures).toEqual([failure]);
    }).pipe(Effect.provideService(Logger.CurrentLoggers, new Set([logger])));
  });

  it.effect("interrupts a pending lookup, closes its caller and releases the port", () =>
    Effect.gen(function* () {
      const port = yield* freePort;
      const looking = yield* Deferred.make<void>();
      const stopped = yield* Deferred.make<void>();
      const server = yield* Scope.fork(yield* Effect.scope);
      yield* listen(
        host,
        port,
        Deferred.succeed(looking, undefined).pipe(
          Effect.andThen(Effect.never),
          Effect.onInterrupt(() => Deferred.succeed(stopped, undefined)),
        ),
      ).pipe(Scope.provide(server));
      const socket = yield* NodeSocket.makeNet({ host, port });
      const pull = yield* Socket.readerBytes(socket);
      yield* Deferred.await(looking);
      yield* Scope.close(server, Exit.void);
      expect(yield* Deferred.isDone(stopped)).toBe(true);
      expect(yield* receive(pull)).toHaveLength(0);
      yield* listen(host, port, Effect.undefined);
    }),
  );

  it.effect("reports an occupied port", () =>
    Effect.gen(function* () {
      const port = yield* freePort;
      yield* listen(host, port, Effect.undefined);
      expect(yield* Effect.flip(listen(host, port, Effect.undefined))).toMatchObject({
        reason: { cause: { code: "EADDRINUSE" } },
      });
    }),
  );

  it.effect.skipIf(process.platform !== "linux")(
    "cannot take the runtime from a paused owner until it has closed its services",
    () =>
      Effect.gen(function* () {
        const path = `\0loft-test-${crypto.randomUUID()}`;
        yield* Effect.scoped(
          Effect.gen(function* () {
            yield* fence(path);
            expect(yield* Effect.isFailure(fence(path))).toBe(true);
          }),
        );
        yield* fence(path);
      }),
  );
});
