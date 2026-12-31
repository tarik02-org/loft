// @module-tag database
import { failureOf } from "@loft/domain/testing/forFile";
import type { OtherService, Service, StartSignIn } from "@loft/domain/Connection";
import { MethodId, OAuthAppId } from "@loft/domain/Connection";
import { CredentialRef } from "@loft/domain/Credential";
import { atAddress, McpServerName } from "@loft/domain/McpServer";
import { makeTracker } from "@loft/mcp/testing/harness";
import { modern, serve } from "@loft/mcp/testing/servers";
import { stays, waitUntil } from "@loft/domain/testing/waiting";
import { NO_ZONE } from "@loft/domain/Zones";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Scope from "effect/Scope";
import { expect, it } from "@effect/vitest";

import { cookieOf, makeMachine, PASSWORD, signIn } from "./support/loft/apiServer.ts";
import { CLIENT, saysWhere, startService } from "./support/fakes/serviceServer.ts";
import { forFile } from "./support/forFile.ts";
import { comeBackAndLeave, signedInBy, startSignIn } from "./support/kits/serviceSignIn.ts";

// Services that no plugin knows, as a person describes them.

const scope = await forFile(Effect.scope);
const outside = <A>(effect: Effect.Effect<A, never, Scope.Scope>) => Scope.provide(effect, scope);

const acme = await forFile(outside(startService({ more: saysWhere })));
const machine = await forFile(makeMachine);
const start = () => machine.start({}, { plugins: [] });
let server = await forFile(start());
await forFile(server.request("POST /api/auth/setup", { body: { secret: server.setupSecret(), password: PASSWORD } }));
const session = await forFile(
  Effect.gen(function* () {
    return cookieOf(yield* signIn(server));
  }),
);
let loft = await forFile(server.loft({ cookie: session }));

const described: OtherService = {
  name: "Acme",
  authorize: `${acme.origin}/authorize`,
  token: `${acme.origin}/token`,
  scopes: ["read"],
  pkce: true,
  secretIn: "post",
  who: null,
};
const describe = (more: Partial<OtherService> = {}) => loft["connections.saveService"]({ ...described, ...more });
const list = () => loft["connections.list"]();
const createApp = ({ id: service, address }: Service, clientId: string, secret: string) =>
  loft["connections.createApp"]({ name: null, service, address, clientId, secret: Redacted.make(secret) });
const begin = ({ id: service, address }: Service, app: OAuthAppId, more: Partial<StartSignIn> = {}) =>
  startSignIn(server, session, {
    service,
    address,
    method: MethodId.make("oauth"),
    name: null,
    zones: NO_ZONE,
    again: null,
    settings: "keychain",
    app,
    ...more,
  });
const signInBy = Effect.fnUntraced(function* (...wanted: Parameters<typeof begin>) {
  const started = yield* begin(...wanted);
  const said = yield* signedInBy(server, started);
  return {
    asked: started.page.searchParams.get("scope"),
    said,
    ref: CredentialRef.make(said["connection"] ?? "loft/none"),
  };
});

it.live("takes addresses with https or on this machine, and nothing else", () =>
  Effect.gen(function* () {
    for (const token of [
      "http://acme.example/token",
      "ftp://acme.example/token",
      "https://me:key@acme.example/token",
    ]) {
      // As somebody sends it who has no form that says so first.
      for (const wrong of [{ token }, { authorize: token }, { who: { at: token, field: "login" } }]) {
        const { text } = yield* server.request("POST /api/rpc", {
          headers: { cookie: session },
          body: { tag: "connections.saveService", payload: { ...described, ...wrong } },
        });
        expect(text).toContain("a whole address with https");
      }
    }
    for (const token of ["https://acme.example/token/", "http://localhost:9/token", "http://[::1]:9/token"]) {
      expect((yield* describe({ name: token.slice(0, 40), token })).other?.token).toBe(token);
    }
    // Without an app there is nothing to sign in to.
    expect((yield* list()).services).toEqual([]);
  }),
);

it.live("signs in to it as often as one likes, and keeps that over a restart", () =>
  Effect.gen(function* () {
    const service = yield* describe();
    expect(service).toMatchObject({ name: "Acme", address: acme.origin, isElsewhere: false });
    const app = yield* createApp(service, CLIENT.id, CLIENT.secret);
    const first = yield* signInBy(service, app);
    expect([first.asked, first.said["signedIn"]]).toEqual(["read", "done"]);
    // Nobody says who that is, so it is an account of its own each time.
    const second = yield* signInBy(service, app);
    expect([first.ref, second.ref]).toEqual(["loft/acme", "loft/acme-2"]);
    yield* server.stop;
    server = yield* start();
    loft = yield* server.loft({ cookie: session });
    const known = yield* list();
    expect(known.services).toEqual([service]);
    expect(known.apps).toMatchObject([{ id: app, name: `Acme · ${new URL(acme.origin).host}`, service: service.id }]);
    expect(known.connections).toMatchObject([
      { ref: first.ref, app, login: null, lacks: [] },
      { ref: second.ref, app },
    ]);
  }),
);

it.live("asks for other scopes once a person says so, and has accounts lack them until then", () =>
  Effect.gen(function* () {
    const [before] = (yield* list()).services;
    const after = yield* describe({ scopes: ["read", "write"] });
    expect(after.id).toBe(before?.id);
    const { connections, apps } = yield* list();
    expect(connections.map(({ lacks }) => lacks)).toEqual([["write"], ["write"]]);
    const again = yield* signInBy(after, apps[0]?.id ?? OAuthAppId.make(""), { again: connections[0]?.ref ?? null });
    expect(again.asked).toBe("read write");
    expect((yield* list()).connections.map(({ lacks }) => lacks)).toEqual([[], ["write"]]);
  }),
);

it.live("has another service for another address, under a name of its own", () =>
  Effect.gen(function* () {
    expect(yield* failureOf(describe({ token: `${acme.origin}/oauth/token` }))).toContain("Acme");
    const other = yield* describe({ name: "Acme two", token: `${acme.origin}/oauth/token` });
    const app = yield* createApp(other, CLIENT.id, CLIENT.secret);
    const [first] = (yield* list()).services;
    expect(other.id).not.toBe(first?.id);
    // It is known by both addresses from then on, and the secret of an app is bound to that.
    expect(yield* failureOf(loft["connections.saveService"]({ ...described, name: "acme TWO" }))).toContain("acme TWO");
    yield* loft["connections.removeApp"]({ id: app });
  }),
);

it.live("lets another one have the name of a service that nothing uses any more", () =>
  Effect.gen(function* () {
    const wrong = yield* describe({ name: "Tides", token: `${acme.origin}/tokn` });
    const right = describe({ name: "Tides", token: `${acme.origin}/oauth/token` });
    const app = yield* createApp(wrong, CLIENT.id, CLIENT.secret);
    expect(yield* failureOf(right)).toContain("Tides");
    yield* loft["connections.removeApp"]({ id: app });
    expect((yield* right).id).not.toBe(wrong.id);
  }),
);

it.live("calls an account after the host where the name of the service has none of these letters", () =>
  Effect.gen(function* () {
    const service = yield* describe({ name: "Архів", token: `${acme.origin}/oauth/token` });
    const app = yield* createApp(service, CLIENT.id, CLIENT.secret);
    const { ref } = yield* signInBy(service, app);
    expect(ref).toBe(`loft/${new URL(acme.origin).host.replace(":", "-")}`);
    yield* loft["credentials.remove"]({ ref });
    yield* loft["connections.removeApp"]({ id: app });
  }),
);

it.live("asks who signed in where a person said so, and has one account for each", () =>
  Effect.gen(function* () {
    const who = { at: `${acme.origin}/me`, field: "login" };
    const service = yield* describe({ name: "Acme people", who });
    // The token goes there, so another address is another service, as with the two others.
    expect((yield* list()).services.map(({ id }) => id)).not.toContain(service.id);
    const app = yield* createApp(service, CLIENT.id, CLIENT.secret);
    acme.now.login = "ann";
    const ann = yield* signInBy(service, app);
    expect((yield* signInBy(service, app)).ref).toBe(ann.ref);
    acme.now.login = "bob";
    const bob = yield* signInBy(service, app);
    expect([ann.ref, bob.ref]).toEqual(["loft/acme-people-ann", "loft/acme-people-bob"]);

    // A field that is not there tells nothing, and signs in all the same.
    expect((yield* describe({ name: "Acme people", who: { ...who, field: "data.name" } })).id).toBe(service.id);
    const nobody = yield* signInBy(service, app);
    expect([nobody.said["signedIn"], nobody.ref]).toEqual(["done", "loft/acme-people"]);
    const logins = new Map((yield* list()).connections.map(({ ref, login }) => [ref, login]));
    expect([ann.ref, bob.ref, nobody.ref].map((ref) => logins.get(ref))).toEqual(["ann", "bob", null]);

    yield* Effect.forEach([ann.ref, bob.ref, nobody.ref], (ref) => loft["credentials.remove"]({ ref }));
    yield* loft["connections.removeApp"]({ id: app });
  }),
);

it.live("signs in to an MCP server whose people sign in there, and renews that", () =>
  Effect.gen(function* () {
    acme.now.expiresIn = 1;
    const { apps, services } = yield* list();
    const [service] = services;
    const app = apps[0]?.id;
    if (service === undefined || app === undefined) {
      throw new Error("The service of the tests before is gone");
    }
    const url = yield* outside(
      serve((origin) => {
        const { serve: answer } = modern(() => makeTracker());
        return (request) =>
          request.url === `${origin}/meta`
            ? Effect.succeed(Response.json({ resource: `${origin}/`, authorization_servers: [acme.origin] }))
            : acme.access.has(request.headers.get("authorization")?.replace("Bearer ", "") ?? "")
              ? answer(request)
              : Effect.succeed(
                  new Response(null, {
                    status: 401,
                    headers: { "www-authenticate": `Bearer resource_metadata="${origin}/meta"` },
                  }),
                );
      }),
    );
    // Nobody went on with this one, which gets its tokens at the same address.
    yield* describe({ name: "AAA", who: { at: `${acme.origin}/nobody`, field: "login" } });
    expect(yield* loft["mcp.try"]({ at: atAddress(url, true) })).toMatchObject({
      place: { service: service.id, address: service.address },
    });
    const name = McpServerName.make("acme-tools");
    yield* loft["mcp.create"]({
      name,
      at: atAddress(url, true),
      signIn: { _tag: "OAuth" },
      zones: NO_ZONE,
      level: null,
    });
    expect((yield* signInBy(service, app, { settings: "mcp", mcpServer: { name, url } })).said).toMatchObject({
      row: "acme-tools",
      signedIn: "done",
    });
    const before = acme.refreshes();
    expect((yield* loft["mcp.status"]({ name })).problem).toBeNull();
    expect(acme.refreshes()).toBeGreaterThan(before);

    // A browser that goes away in the middle takes the account from neither the keychain nor the server.
    yield* loft["mcp.save"]({ name, at: atAddress(url, true), signIn: { _tag: "OAuth" }, zones: NO_ZONE });
    const [asked, mayAnswer] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()];
    acme.now.gave = Effect.andThen(Deferred.succeed(asked, undefined), Deferred.await(mayAnswer));
    const { path, browser } = yield* begin(service, app, { settings: "mcp", mcpServer: { name, url } });
    yield* comeBackAndLeave(server, path, { cookie: browser }, Deferred.await(asked));
    const usedNow = Effect.map(loft["mcp.list"](), (all) => all.find((one) => one.name === name)?.signIn);
    yield* usedNow.pipe(stays((now) => now?._tag === "OAuth"));
    yield* Deferred.succeed(mayAnswer, undefined);
    yield* usedNow.pipe(waitUntil("the server to have the account", (now) => now?._tag === "Credential"));
    acme.now.gave = Effect.void;
  }),
);

it.live("goes with the last of its apps and accounts", () =>
  Effect.gen(function* () {
    const { apps, connections } = yield* list();
    yield* loft["mcp.remove"]({ name: McpServerName.make("acme-tools") });
    yield* Effect.forEach(apps, ({ id }) => loft["connections.removeApp"]({ id }));
    // Whoever is signed in there still may add the app again.
    expect((yield* list()).services).toHaveLength(1);
    yield* Effect.forEach(connections, ({ ref }) => loft["credentials.remove"]({ ref }));
    expect((yield* list()).services).toEqual([]);
  }),
);
