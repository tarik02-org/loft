import * as NodeSocketServer from "@effect/platform-node/NodeSocketServer";
import type { Environment } from "@loft/domain/Environment";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

import { EnvironmentPorts } from "../../src/environments/EnvironmentPorts.ts";

/** Says to whoever connects what they said, until they have said all. */
export const echoes = Effect.gen(function* () {
  const { address, run: serve } = yield* NodeSocketServer.make({ host: "127.0.0.1", port: 0, allowHalfOpen: true });
  yield* serve((socket) =>
    Effect.gen(function* () {
      const { pull } = yield* socket.reader;
      const { writeAll } = yield* socket.writer;
      return yield* Effect.forever(Effect.flatMap(pull, writeAll));
    }).pipe(Effect.scoped, Effect.ignore),
  ).pipe(Effect.forkScoped);
  return address._tag === "UnixPathAddress" ? 0 : address.port;
});

/** Sends so much to a port of an environment, or of a host that it reaches, and tells whether the same came back. */
export const throughPort = Effect.fnUntraced(function* (at: Environment, port: number, size: number, host?: string) {
  const ports = yield* EnvironmentPorts;
  const { input, output } = yield* host === undefined ? ports.connect(at, port) : ports.reach(at, { host, port });
  const sent = Uint8Array.from({ length: size }, (_, index) => index % 251);
  yield* Effect.forkScoped(Stream.run(Stream.succeed(sent), input));
  return Buffer.compare(sent, Buffer.concat(yield* Stream.runCollect(output))) === 0;
}, Effect.scoped);
