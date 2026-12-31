// A whole Loft: that requests for a portal's host never come to the app or the API, and what ends with the plugin.
// @module-tag database
// @module-tag slow
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeWS from "@effect/platform-node/NodeWS";
import { expect, it } from "@effect/vitest";
import { waitUntil } from "@loft/domain/testing/waiting";
import { namedIn } from "@loft/domain/Zones";
import { PortalRpcs } from "@loft/plugin-portal/PortalRpcs";
import { createServer } from "@loft/utils/adapters/NodeHttp";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as HttpServer from "effect/http/HttpServer";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import { cookieOf, makeMachine, PASSWORD, setUpAsking } from "./support/loft/apiServer.ts";
import { forFile } from "./support/forFile.ts";
import { freePort } from "./support/localServer.ts";

const HOST = "loft.example.com";
const DOMAIN = "pages.example.com";
const machine = await forFile(makeMachine);
const server = await forFile(machine.start({ LOFT_ORIGIN: `https://${HOST}`, LOFT_LOCAL_ENVIRONMENT: "true" }));
const { ask, headers } = await forFile(setUpAsking(server, { host: HOST }));

/** A dev server that says what it was asked for. */
const devPort = await forFile(
  Effect.gen(function* () {
    const services = yield* Layer.build(
      Layer.effect(
        HttpServer.HttpServer,
        Effect.gen(function* () {
          const http = yield* HttpServer.HttpServer;
          yield* http.serve(
            Effect.map(HttpServerRequest.HttpServerRequest, ({ url }) => HttpServerResponse.text(`dev ${url}`)),
          );
          return http;
        }),
      ).pipe(Layer.provide(NodeHttpServer.layer(createServer, { port: 0, host: "127.0.0.1" }))),
    );
    const { address } = yield* Effect.provideContext(HttpServer.HttpServer, services);
    return "port" in address ? address.port : 0;
  }),
);

const decodeExit = (text: string) => JSON.parse(text).exit;
const ofPortal = Effect.fnUntraced(function* (tag: keyof typeof REQUESTS, payload: unknown = null) {
  const { text } = yield* server.request("POST /api/plugins/portal/rpc", { headers, body: { tag, payload } });
  const exit = decodeExit(text);
  return exit._tag === "Success" ? exit.value : yield* Effect.die(new Error(`${tag}: ${text}`));
});
const REQUESTS = Object.fromEntries(PortalRpcs.requests);

const at = (host: string, path: string) =>
  Effect.map(server.request(`GET ${path}`, { headers: { host } }), ({ status, text }) => [status, text] as const);

it.live("has all of a portal's host, and nothing of any other", () =>
  Effect.gen(function* () {
    const [environment] = yield* ask("environments.list");
    const project = yield* ask("projects.create", {
      parentId: null,
      name: "Tides",
      zoneId: namedIn(environment.zones)[0],
      settings: {},
    });
    yield* ask("projects.equip", { projectId: project.id, attach: [environment.id] });
    yield* ofPortal("setDomain", { domain: DOMAIN });
    const portal = yield* ofPortal("openPortal", {
      projectId: project.id,
      target: { _tag: "Port", environmentId: environment.id, port: devPort },
      name: "Tides",
      audience: "everybody",
      lasts: "day",
    });
    const { host } = new URL(portal.url);
    expect(host).toBe(`${portal.label}.${DOMAIN}`);

    // Paths that Loft has itself, too.
    const paths = ["/", "/api/health", "/api/auth", "/sw.js", "/mcp"];
    const answers = yield* Effect.forEach(paths, (path) => at(host, path));
    expect(answers).toEqual(paths.map((path) => [200, `dev ${path}`]));
    expect((yield* at(`other-abcde.${DOMAIN}`, "/api/health"))[0]).toBe(404);
    // Whoever looks after containers asks by an address of its own.
    expect(yield* at("10.0.0.7:4400", "/api/health")).toEqual([200, '{"status":"ready"}']);
    expect((yield* at(HOST, "/api/auth"))[0]).toBe(200);
    expect((yield* at(DOMAIN, "/api/auth"))[0]).toBe(403);

    // Off, it lets nobody through, and on again what is not over is there again.
    yield* ask("plugins.turn", { id: "portal", isOn: false });
    yield* at(host, "/api/auth").pipe(waitUntil("the plugin to stop", ([status]) => status === 403));
    yield* ask("plugins.turn", { id: "portal", isOn: true });
    yield* at(host, "/tides").pipe(waitUntil("the portal to be there again", ([status]) => status === 200));

    // Its own host stays Loft's, whatever domain is taken.
    yield* ofPortal("setDomain", { domain: "example.com" });
    expect((yield* at(HOST, "/api/health"))[1]).toBe('{"status":"ready"}');

    yield* ofPortal("setDomain", { domain: DOMAIN });
    yield* ask("projects.remove", { projectId: project.id });
    expect((yield* at(host, "/"))[0]).toBe(404);
  }),
);

it.live("shows what an agent has shown last to whom it is for, and Loft to nobody by it", () =>
  Effect.gen(function* () {
    const project = yield* ask("projects.create", { parentId: null, name: "Reports", settings: {} });
    yield* ofPortal("setDomain", { domain: DOMAIN });
    const shows = Effect.fnUntraced(function* (page: string) {
      const calls = [
        ["bash", { command: `echo '${page}' > tides.html`, at: "workspace" }],
        ["crafts__show", { path: "tides.html", at: "workspace", title: "The tides" }],
      ] as const;
      yield* ask("threads.start", {
        place: { projectId: project.id },
        model: "demo/echo",
        effort: null,
        message: {
          text: calls.map(([name, input]) => `! ${name} ${JSON.stringify(input)}`).join("\nthen "),
          attachmentIds: [],
        },
      });
    });
    const crafts = Effect.map(
      server.request("POST /api/plugins/crafts/rpc", {
        headers,
        body: { tag: "list", payload: { projectId: project.id } },
      }),
      ({ text }) => decodeExit(text).value,
    );
    yield* shows("<h1>one</h1>");
    const [craft] = yield* crafts.pipe(waitUntil("the craft", (all) => all.length === 1));
    const portal = yield* ofPortal("openPortal", {
      projectId: project.id,
      target: { _tag: "Craft", craftId: craft.id },
      name: "The tides",
      audience: "everybody",
      lasts: "day",
    });
    const { host } = new URL(portal.url);
    const [status, page] = yield* at(host, "/");
    expect([status, page.includes("<h1>one</h1>")]).toEqual([200, true]);
    expect((yield* at(host, "/api/health"))[0]).toBe(404);
    yield* shows("<h1>two</h1>");
    yield* at(host, "/").pipe(waitUntil("the next version", ([, now]) => now.includes("<h1>two</h1>")));
    yield* ask("projects.remove", { projectId: project.id });
    expect((yield* at(host, "/"))[0]).toBe(404);
  }),
);

it.live("leads to another Loft that is tried out, which signs people in there and opens its WebSocket", () =>
  Effect.gen(function* () {
    const [environment] = yield* ask("environments.list");
    const project = yield* ask("projects.create", {
      parentId: null,
      name: "Trial",
      zoneId: namedIn(environment.zones)[0],
      settings: {},
    });
    yield* ask("projects.equip", { projectId: project.id, attach: [environment.id] });
    yield* ofPortal("setDomain", { domain: DOMAIN });
    const port = yield* freePort;
    const { url } = yield* ofPortal("openPortal", {
      projectId: project.id,
      target: { _tag: "Port", environmentId: environment.id, port },
      name: "Trial",
      audience: "everybody",
      lasts: "day",
    });
    const { host, origin } = new URL(url);
    const tried = yield* makeMachine;
    yield* Effect.addFinalizer(() => tried.dispose);
    const { setupSecret } = yield* tried.start({ LOFT_ORIGIN: origin }, { port });

    const setUp = (from: string) =>
      server.request("POST /api/auth/setup", {
        headers: { host, origin: from },
        body: { secret: setupSecret(), password: PASSWORD },
      });
    expect((yield* setUp("https://evil.example")).status).toBe(403);
    const signedIn = yield* setUp(origin);
    expect(signedIn.status).toBe(204);
    const cookie = cookieOf(signedIn);
    // Not that of Node.js, which has no say in `Host`.
    const opens = (from: string) =>
      Effect.callback<boolean>((resume) => {
        const socket = new NodeWS.WebSocket(`ws://${server.host}/api/rpc`, { headers: { host, origin: from, cookie } });
        socket.on("open", () => {
          socket.close();
          resume(Effect.succeed(true));
        });
        socket.on("error", () => {
          resume(Effect.succeed(false));
        });
      });
    expect(yield* opens(origin)).toBe(true);
    expect(yield* opens("https://evil.example")).toBe(false);
  }).pipe(Effect.scoped),
);
