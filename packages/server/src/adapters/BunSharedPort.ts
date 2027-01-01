import * as BunHttpServer from "@effect/platform-bun/BunHttpServer";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import type { FileSystem } from "effect/FileSystem";
import { flow } from "effect/Function";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type { Path } from "effect/Path";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import type { HttpMiddleware } from "effect/http/HttpMiddleware";
import * as Headers from "effect/http/Headers";
import * as HttpServer from "effect/http/HttpServer";
import * as Request from "effect/http/HttpServerRequest";
import * as Response from "effect/http/HttpServerResponse";
import * as NetAddress from "effect/net/NetAddress";

import { OwnTls } from "../secrets/OwnTls.ts";
import type { Answering } from "../secrets/OwnTls.ts";
import { writePin } from "../secrets/ownPin.ts";
import type { DataDirectory } from "../site/DataDirectory.ts";
import { OWN_TLS } from "../site/Site.ts";
import { destination, relay } from "./BunRelay.ts";

export class Front extends Context.Service<Front, { readonly drain: Effect.Effect<void> }>()("@loft/server/BunFront") {}

// platform-bun exposes the address but not the source port of a request.
const portOf = (request: Request.HttpServerRequest): number | undefined => {
  if (!("bunServer" in request)) {
    return undefined;
  }
  const server = request.bunServer;
  if (typeof server !== "object" || !server || !("requestIP" in server) || typeof server.requestIP !== "function") {
    return undefined;
  }
  const address: unknown = server.requestIP(request.source);
  return typeof address === "object" && address && "port" in address && typeof address.port === "number"
    ? address.port
    : undefined;
};

const make = Effect.fnUntraced(function* (host: string, port: number, reusePort: boolean, isHere: boolean) {
  const hostname = Result.isSuccess(NetAddress.ipFromString(host))
    ? host
    : (yield* Effect.promise(() => Bun.dns.lookup(host, { socketType: "tcp" })))[0]?.address;
  if (!hostname) {
    return yield* Effect.die("Could not resolve LOFT_HOST");
  }
  const own = yield* OwnTls;
  const files = yield* Effect.context<DataDirectory | FileSystem | Path>();
  let address = NetAddress.inetAddressUnsafe(NetAddress.ipv4Loopback, port);
  let drain = Effect.void;
  const http = HttpServer.make({
    get address() {
      return address;
    },
    serve: Effect.fnUntraced(function* <E>(
      app: Effect.Effect<Response.HttpServerResponse, E, Request.HttpServerRequest | Scope.Scope>,
      middleware?: HttpMiddleware,
    ) {
      const scope = yield* Effect.scope;
      const open = Effect.fnUntraced(function* (pair?: Answering) {
        const backend = yield* BunHttpServer.make({
          hostname: "127.0.0.1",
          port: 0,
          development: false,
          ...(pair && { tls: { cert: pair.certificates, key: Redacted.value(pair.key) } }),
          websocket: { perMessageDeflate: true },
          gracefulShutdownTimeout: "2 seconds",
        }).pipe(Effect.orDie);
        if (!("port" in backend.address)) {
          return yield* Effect.die("Expected a TCP listener");
        }
        const target = destination(backend.address.port);
        const routed = Effect.flatMap(Request.HttpServerRequest, (request) =>
          Option.isSome(request.remoteAddress) || (reusePort && !pair && request.url === "/api/health")
            ? app
            : Effect.succeed(Response.empty({ status: 403 })),
        );
        const serve: Parameters<typeof HttpServer.make>[0]["serve"] = backend.serve;
        const mark: HttpMiddleware = (effect) =>
          Effect.updateService(effect, Request.HttpServerRequest, (request) => {
            const remote = Option.fromNullishOr(target.visitors.get(portOf(request) ?? -1));
            return request.modify({
              remoteAddress: remote,
              peerAddress: remote,
              headers: pair
                ? Headers.set(request.headers, OWN_TLS, pair.pin)
                : Headers.remove(request.headers, OWN_TLS),
            });
          });
        yield* serve(routed, middleware ? flow(middleware, mark) : mark);
        return target;
      });
      const plain = yield* open();
      const secure = Effect.fnUntraced(function* (pair: Answering | undefined) {
        if (!pair) {
          return undefined;
        }
        const generation = yield* Scope.fork(scope);
        const target = yield* open(pair).pipe(Scope.provide(generation));
        if (isHere) {
          yield* writePin(pair.pin).pipe(Effect.provideContext(files), Effect.orDie);
        }
        return { pin: pair.pin, target, generation };
      });
      let current = yield* secure(yield* own.now);
      yield* own.each.pipe(
        Stream.runForEach(
          Effect.fnUntraced(function* (pair) {
            if (pair?.pin === current?.pin) {
              return;
            }
            const before = current;
            current = yield* secure(pair);
            if (before) {
              yield* Effect.andThen(before.target.empty.await, Scope.close(before.generation, Exit.void)).pipe(
                Effect.forkIn(scope),
              );
            }
          }),
        ),
        Effect.forkIn(scope),
      );
      if (reusePort) {
        const options = { proxy: false, redirect: "error" } as const;
        yield* HttpClient.HttpClient.pipe(
          Effect.map(HttpClient.filterStatusOk),
          Effect.flatMap((client) => client.get(`http://127.0.0.1:${plain.port}/api/health`)),
          Effect.flatMap((response) => response.text),
          Effect.provide(FetchHttpClient.layer),
          Effect.provideService(FetchHttpClient.RequestInit, options),
          Effect.timeout("5 seconds"),
          Effect.orDie,
        );
      }
      const front = relay(plain, () => current?.target);
      const listener = Bun.listen({ hostname, port, reusePort, socket: front.socket });
      let stopped = false;
      const stop = () => {
        if (!stopped) {
          stopped = true;
          listener.stop(false);
        }
      };
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          stop();
          front.close();
        }),
      );
      address = NetAddress.inetAddressFromIpStringUnsafe(listener.hostname, listener.port);
      drain = Effect.andThen(Effect.sync(stop), front.drained.pipe(Effect.timeoutOption("10 seconds"), Effect.asVoid));
    }),
  });
  return Context.make(HttpServer.HttpServer, http).pipe(Context.add(Front, { drain: Effect.suspend(() => drain) }));
});

export const layer = (hostname: string, port: number, { reusePort = false, isHere = false } = {}) =>
  Layer.merge(BunHttpServer.layerHttpServices, Layer.effectContext(make(hostname, port, reusePort, isHere)));
