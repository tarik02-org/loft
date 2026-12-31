import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { createServer } from "@loft/utils/adapters/NodeHttp";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Random from "effect/Random";

/** Has a server of Effect listen on this port. */
export const listenAt = (port: number) => NodeHttpServer.layer(createServer, { port, host: "127.0.0.1" });

const PORTS = 6000;
/**
 * A free port of this machine, which something is to have later, and which is nobody else's until the scope closes. It is
 * below those that the system gives to whoever asks for any. While nobody listens there yet, no other test can tell that
 * it is taken: so whoever takes one listens at the port `PORTS` above it, which ends with this process at the latest.
 */
export const freePort = Random.nextIntBetween(20_000, 20_000 + PORTS).pipe(
  Effect.tap((port) => Effect.scoped(Layer.build(listenAt(port)))),
  Effect.tap((port) => Layer.build(listenAt(port + PORTS))),
  Effect.retry({ times: 20 }),
  Effect.orDie,
);
