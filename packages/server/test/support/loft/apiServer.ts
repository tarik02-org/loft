import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import Undici from "@effect/platform-node/Undici";
import { LoftRpcs } from "@loft/domain/LoftRpcs";
import { piPlugin } from "@loft/plugin-pi/server/plugin";
import * as Clock from "effect/Clock";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Console from "effect/Console";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as Kdf from "effect/crypto/Kdf";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServer from "effect/http/HttpServer";
import * as RpcClient from "effect/rpc/RpcClient";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as Socket from "effect/socket/Socket";
import * as SqlClient from "effect/sql/SqlClient";

import { ApiLive } from "../../../src/http/Api.ts";
import { served } from "../../../src/http/serving.ts";
import { AuthLive } from "../../../src/auth/AuthLive.ts";
import { installedPlugins } from "../installed.ts";
import * as NodeCertificates from "../../../src/adapters/NodeCertificates.ts";
import * as NodeRsaKeys from "../../../src/adapters/NodeRsaKeys.ts";
import * as NodeSharedPort from "../../../src/adapters/NodeSharedPort.ts";
import { ServicesLive } from "../../../src/runtime.ts";
import { issueSetupLink } from "../../../src/auth/setupLink.ts";
import { DataDirectory } from "../../../src/site/DataDirectory.ts";
import { KeyUnavailable, SystemKey } from "../../../src/secrets/systemKey.ts";
import { OwnTls } from "../../../src/secrets/OwnTls.ts";
import { SiteLive } from "../../../src/site/SiteLive.ts";
import { TelemetryLive } from "../../../src/telemetry/TelemetryLive.ts";
import { withoutMinutes } from "../hastened.ts";
import { losable } from "./losable.ts";
import { scriptClient } from "./scriptClient.ts";
import { MigratedDatabase } from "./migratedDatabase.ts";

export const PASSWORD = "correct horse battery";
const LINK = /https?:\/\/\S+#setup=(\S+)/;

export type StartOptions = NonNullable<Parameters<typeof ServicesLive>[0]> & {
  readonly site?: typeof SiteLive;
  readonly port?: number;
  /** As on another machine: with a data directory of its own, which has only the key of this one. */
  readonly isElsewhere?: boolean;
  /** Instead of `withoutMinutes`. */
  readonly clock?: Clock.Clock;
};

/** One that takes any method is one for each, as nobody can ask with `*`. */
const routesOf = ({ method, path }: { readonly method: string; readonly path: string }): ReadonlyArray<string> =>
  (method === "*" ? ["GET", "HEAD", "OPTIONS", "POST", "PUT", "PATCH", "DELETE"] : [method]).map(
    (one) => `${one} ${path}`,
  );

const typeOf = (body: unknown) =>
  body instanceof URLSearchParams ? "application/x-www-form-urlencoded" : "application/json";

/** What the machine keeps between two runs of the server: its database and its data directory. */
export const makeMachine = Effect.gen(function* () {
  const whole = yield* Scope.fork(yield* Effect.scope);
  const base = yield* Layer.build(
    Layer.mergeAll(NodeServices.layer, NodeCrypto.layer, NodeRsaKeys.layer, NodeCertificates.layer, MigratedDatabase),
  ).pipe(Scope.provide(whole));
  const here = Effect.provideContext(base);
  const dataDir = yield* (yield* Effect.map(FileSystem.FileSystem, (fs) => fs).pipe(here))
    .makeTempDirectoryScoped()
    .pipe(Scope.provide(whole));

  const InPlace = Layer.succeed(DataDirectory, { path: dataDir });
  const elsewhere = Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* fs.makeTempDirectoryScoped();
    yield* fs.copyFile(`${dataDir}/secrets.key`, `${path}/secrets.key`);
    return { path };
  }).pipe(Scope.provide(whole), here, Effect.orDie);

  /** The server as `main.ts` runs it, on a free port unless it is told another. */
  const start = Effect.fnUntraced(function* (
    env: Record<string, string> = {},
    {
      site = SiteLive,
      port = 0,
      plugins = installedPlugins,
      clock = withoutMinutes,
      isElsewhere = false,
      ...services
    }: StartOptions = {},
  ) {
    // It goes before what it stands on.
    const scope = yield* Scope.fork(whole);
    const routes: Array<string> = [];
    // Tells which routes there really are, so that none can be forgotten in a list.
    const Recorded = Layer.effect(
      HttpRouter.HttpRouter,
      Effect.map(HttpRouter.HttpRouter, (router) =>
        HttpRouter.HttpRouter.of({
          ...router,
          add: (method, path, handler, options) => {
            routes.push(...routesOf({ method, path }));
            return router.add(method, path, handler, options);
          },
          addAll: (added) => {
            routes.push(...added.flatMap(routesOf));
            return router.addAll(added);
          },
        }),
      ),
    );
    const logged: Array<string> = [];
    const Logged = Layer.succeed(Console.Console, {
      ...globalThis.console,
      log: (line: string) => {
        logged.push(line);
      },
    });
    const http = NodeSharedPort.createServer({ headersTimeout: 60_000 });
    const server = yield* Layer.build(
      served(ApiLive.pipe(Layer.provide(Recorded)), { disableListenLog: true }).pipe(
        Layer.provideMerge(NodeHttpServer.layer(() => http.server, { port, host: "127.0.0.1" })),
        Layer.provideMerge(
          ServicesLive({
            plugins: [piPlugin, ...plugins.filter(({ id }) => id !== piPlugin.id)],
            ...services,
          }),
        ),
        Layer.provide(AuthLive({ hashedBy: Kdf.argon2id({ memory: 64, passes: 1, parallelism: 1 }) })),
        Layer.provide(site),
        Layer.provide(isElsewhere ? Layer.effect(DataDirectory, elsewhere) : InPlace),
        Layer.provide(
          Layer.succeed(SystemKey, {
            system: "linux",
            protect: () => new KeyUnavailable({ reason: "No keyring." }),
            recover: () => new KeyUnavailable({ reason: "No keyring." }),
          }),
        ),
        Layer.provide(TelemetryLive),
        Layer.provide(Logged),
        Layer.provide(
          ConfigProvider.layer(
            ConfigProvider.fromUnknown({
              LOFT_DEMO: "true",
              LOFT_DEMO_PACE: "3000",
              LOFT_MODELS_DEV_URL: "off",
              ...env,
            }),
          ),
        ),
        Layer.provide(Layer.succeedContext(losable(base))),
        Layer.provide(Layer.succeed(Clock.Clock, clock)),
      ),
    ).pipe(Scope.provide(scope));
    http.begin();
    const ownTls = Context.get(server, OwnTls);
    yield* ownTls.each.pipe(
      Stream.runForEach((answering) =>
        Effect.sync(() => {
          http.answerTls(answering);
        }),
      ),
      Effect.forkIn(scope),
    );
    const { address } = Context.get(server, HttpServer.HttpServer);
    const host = `127.0.0.1:${"port" in address ? address.port : 0}`;

    // Not `fetch`, which has no say in `Host`.
    const request = Effect.fnUntraced(function* (
      route: string,
      { headers = {}, body }: { readonly headers?: Record<string, string>; readonly body?: unknown } = {},
    ) {
      const [method = "GET", path = "/"] = route.split(" ");
      const answer = yield* Effect.promise(() =>
        Undici.request(`http://${host}${path}`, {
          method,
          headers: body === undefined ? headers : { "content-type": typeOf(body), ...headers },
          body: body === undefined ? null : body instanceof URLSearchParams ? body.toString() : JSON.stringify(body),
        }),
      );
      const cookie = [answer.headers["set-cookie"] ?? []].flat().join("\n");
      const cached = [answer.headers["cache-control"] ?? []].flat().join();
      return { status: answer.statusCode, cookie, cached, text: yield* Effect.promise(() => answer.body.text()) };
    });
    return {
      host,
      routes,
      ownTls,
      /** What it printed, line by line. */
      logged,
      request,
      /** The HTTP status of a request over RPC. A refusal by its handler is an answer too, so a 200. */
      statusOf: (tag: string, headers: Record<string, string>, payload: unknown = null) =>
        Effect.map(request("POST /api/rpc", { headers, body: { tag, payload } }), ({ status }) => status),
      /** Asks over RPC as a script does, with a POST for each request. */
      loft: (headers: Record<string, string>) =>
        Scope.provide(
          scriptClient(`http://${host}`, () => headers),
          scope,
        ),
      /** The setup link it logged. */
      setupLink: () => logged.map((line) => LINK.exec(line)?.[0]).find((link) => link !== undefined),
      /** The secret of that link. */
      setupSecret: () => logged.map((line) => LINK.exec(line)?.[1]).find((secret) => secret !== undefined),
      stop: Scope.close(scope, Exit.void),
    };
  });

  return {
    start,
    dataDir,
    sql: <A>(use: (sql: SqlClient.SqlClient) => Effect.Effect<A, unknown>) =>
      here(Effect.flatMap(SqlClient.SqlClient, use)),
    /** As the `reset-password` command does, and answers with the secret. */
    resetLink: (lasts = Duration.hours(1)) =>
      issueSetupLink(lasts).pipe(
        Effect.provide([SiteLive, InPlace]),
        here,
        Effect.map((link) => LINK.exec(link)?.[1] ?? ""),
      ),
    dispose: Scope.close(whole, Exit.void),
  };
});
// Under names, as the compiler would write all of them out.
export interface Machine extends Effect.Success<typeof makeMachine> {}
export interface Server extends Effect.Success<ReturnType<Machine["start"]>> {}

/** What the browser would send back. */
export const cookieOf = ({ cookie }: { readonly cookie: string }): string => cookie.split(";")[0] ?? "";

export const signIn = (server: Server, password = PASSWORD, headers: Record<string, string> = {}) =>
  server.request("POST /api/auth/sign-in", { body: { password }, headers });

/** Sets the password, and asks over RPC as a script does, by names and with whatever payload a test wants to send. */
export const setUpAsking = Effect.fnUntraced(function* (server: Server, more: Record<string, string> = {}) {
  const setup = yield* server.request("POST /api/auth/setup", {
    headers: more,
    body: { secret: server.setupSecret(), password: PASSWORD },
  });
  const headers = { ...more, cookie: cookieOf(setup) };
  const exitOf = Effect.fnUntraced(function* (tag: string, payload: unknown = null) {
    return JSON.parse((yield* server.request("POST /api/rpc", { headers, body: { tag, payload } })).text).exit;
  });
  const ask = Effect.fnUntraced(function* (tag: string, payload: unknown = null) {
    const exit = yield* exitOf(tag, payload);
    if (exit._tag !== "Success") {
      throw new Error(`${tag}: ${JSON.stringify(exit)}`);
    }
    return exit.value;
  });
  return { headers, exitOf, ask };
});

/** Whether a WebSocket opens, and the one that did. */
export const connect = (url: string, headers: Record<string, string>) =>
  Effect.callback<WebSocket | undefined>((resume) => {
    const socket = new WebSocket(url, { headers });
    socket.addEventListener("open", () => {
      resume(Effect.succeed(socket));
    });
    socket.addEventListener("error", () => {
      resume(Effect.undefined);
    });
  });

/** The app in one browser: one WebSocket, until the scope closes. */
export const browser = Effect.fnUntraced(function* (headers: Record<string, string>, at: Server) {
  const protocol = yield* RpcClient.makeProtocolSocket().pipe(
    Effect.provide(
      Layer.merge(
        Layer.provide(
          Socket.layerWebSocket(`ws://${at.host}/api/rpc`),
          Layer.succeed(Socket.WebSocketConstructor, (url) => new WebSocket(url, { headers })),
        ),
        RpcSerialization.layerJson,
      ),
    ),
  );
  return yield* RpcClient.make(LoftRpcs).pipe(Effect.provideService(RpcClient.Protocol, protocol));
});
