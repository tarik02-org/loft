// @module-tag database
import { databaseNow } from "@loft/database/time";
import { failureOf } from "@loft/domain/testing/forFile";
import Undici from "@effect/platform-node/Undici";
import { MethodId, OAuthAppId, ServiceId, StartedSignIn } from "@loft/domain/Connection";
import type { NewOAuthApp, StartSignIn } from "@loft/domain/Connection";
import { CredentialRef } from "@loft/domain/Credential";
import { LoftRpcs } from "@loft/domain/LoftRpcs";
import { oauthAppSecretId } from "@loft/domain/Secret";
import { ThreadId } from "@loft/domain/Thread";
import * as Clock from "effect/Clock";
import { stays, waitUntil } from "@loft/domain/testing/waiting";
import { wayBackIn } from "@loft/domain/wayBack";
import { NO_ZONE, onlyIn } from "@loft/domain/Zones";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Latch from "effect/Latch";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import type * as Rpc from "effect/rpc/Rpc";
import * as RpcClient from "effect/rpc/RpcClient";
import type * as RpcGroup from "effect/rpc/RpcGroup";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Socket from "effect/socket/Socket";
import { beforeEach, expect, it } from "@effect/vitest";

import { clockWith } from "@loft/domain/testing/clockWith";
import { askPlugin } from "./support/loft/openPage.ts";
import { cookieOf, makeMachine, PASSWORD, signIn } from "./support/loft/apiServer.ts";
import type { Server } from "./support/loft/apiServer.ts";
import { CLIENT, OctoRpcs, octoPlugin, PERSONAL_TOKEN, startService } from "./support/fakes/serviceServer.ts";
import { forFile } from "./support/forFile.ts";
import {
  comeBack as comeBackTo,
  comeBackElsewhere,
  shellLinkIn,
  startSignIn as startAt,
} from "./support/kits/serviceSignIn.ts";

const scope = await forFile(Effect.scope);
const outside = <A>(effect: Effect.Effect<A, never, Scope.Scope>) => Scope.provide(effect, scope);

const octo = await forFile(outside(startService()));
const machine = await forFile(makeMachine);
/** How far the clock of the servers is ahead of the real one, in milliseconds. */
let ahead = 0;
const real = Effect.runSync(Clock.Clock);
const clock = clockWith(real, { now: () => real.currentTimeMillisUnsafe() + ahead });
/** A token that lasts for a second is over after this. */
const aSecondLater = () => {
  ahead += 1100;
};
const start = () => machine.start({}, { plugins: [octoPlugin(octo.origin)], clock });
let server = await forFile(start());
await forFile(server.request("POST /api/auth/setup", { body: { secret: server.setupSecret(), password: PASSWORD } }));
const session = await forFile(
  Effect.gen(function* () {
    return cookieOf(yield* signIn(server));
  }),
);

const service = ServiceId.make("octo");
const [oauth, token] = [MethodId.make("oauth"), MethodId.make("token")];
const address = octo.origin;
const host = new URL(address).host.replace(":", "-");

const decodeStarted = Schema.decodeUnknownSync(Schema.fromJsonString(StartedSignIn));
const byPost = await forFile(server.loft({ cookie: session }));
const [zone] = await forFile(byPost["zones.list"]());
const zones = zone === undefined ? NO_ZONE : onlyIn(zone.id);

/** As the app connects, with a session. */
const clientOf = Effect.fnUntraced(function* <Rpcs extends Rpc.Any>(
  on: Server,
  path: string,
  group: RpcGroup.RpcGroup<Rpcs>,
) {
  const Connector = Layer.succeed(
    Socket.WebSocketConstructor,
    (url) => new WebSocket(url, { headers: { cookie: session } }),
  );
  const protocol = yield* RpcClient.makeProtocolSocket().pipe(
    Effect.provide(
      Layer.merge(
        Layer.provide(Socket.layerWebSocket(`ws://${on.host}${path}`), Connector),
        RpcSerialization.layerJson,
      ),
    ),
  );
  return yield* RpcClient.make(group).pipe(Effect.provideService(RpcClient.Protocol, protocol));
});
type Loft = Effect.Success<ReturnType<typeof clientOf<RpcGroup.Rpcs<typeof LoftRpcs>>>>;
const ask = <A, E>(use: (loft: Loft) => Effect.Effect<A, E, Scope.Scope>, on = server) =>
  clientOf(on, "/api/rpc", LoftRpcs).pipe(Effect.flatMap(use), Effect.scoped);

const all = () => ask((loft) => loft["connections.list"]());
/** What a plugin gets, or why it gets nothing. */
const read = (ref: string, on = server) =>
  askPlugin(on.host, { cookie: session }, "octo", OctoRpcs).pipe(
    Effect.flatMap((plugin) => plugin.read({ ref: CredentialRef.make(ref) })),
    Effect.map((given) => given.token),
    Effect.catch((problem) => Effect.succeed(`! ${String(problem)}`)),
    Effect.scoped,
  );
const enterClient = (more: Partial<NewOAuthApp> = {}) =>
  ask((loft) =>
    loft["connections.createApp"]({
      name: null,
      service,
      address,
      clientId: CLIENT.id,
      secret: Redacted.make(CLIENT.secret),
      ...more,
    }),
  );
/** The app that sign-ins are by, unless a test says another one. */
let entered = OAuthAppId.make(crypto.randomUUID());

const startSignIn = (more: Partial<StartSignIn> = {}) =>
  startAt(server, session, {
    service,
    address,
    method: oauth,
    app: entered,
    name: null,
    zones,
    again: null,
    settings: "octo",
    ...more,
  });
const comeBack = (path: string, headers: Record<string, string>) => comeBackTo(server, path, headers);
const signInAs = Effect.fnUntraced(function* (login: string, more: Partial<StartSignIn> = {}) {
  octo.now.login = login;
  const { path, browser } = yield* startSignIn(more);
  const { connection = "", signedIn = "" } = yield* comeBack(path, { cookie: browser });
  return { ref: CredentialRef.make(connection || "loft/none"), end: signedIn };
});
const connectionOf = Effect.fnUntraced(function* (ref: string) {
  return (yield* all()).connections.find((one) => one.ref === ref);
});

/** How the service is before a test changes it. */
const usually = { ...octo.now };
beforeEach(() => {
  Object.assign(octo.now, usually);
});

it.live("asks for the OAuth client once, and never gives its secret back", () =>
  Effect.gen(function* () {
    expect(yield* failureOf(startSignIn())).toContain("no OAuth app");
    expect(yield* failureOf(enterClient({ secret: null }))).toContain("secret");
    entered = yield* enterClient();
    const { apps, services } = yield* all();
    const name = `Octo · ${new URL(address).host}`;
    expect(apps).toEqual([
      { id: entered, name, service, address, clientId: CLIENT.id, hasSecret: true, callback: null },
    ]);
    expect(services.map(({ id, methods }) => [id, methods.map(({ _tag }) => _tag)])).toContainEqual([
      "octo",
      ["OAuth", "Token"],
    ]);
    const rows = yield* machine.sql((sql) => sql`SELECT oauth_apps::text AS row FROM oauth_apps`);
    const text = JSON.stringify([rows, apps]);
    expect(text).not.toContain(CLIENT.secret);
    expect(text).not.toContain(Buffer.from(CLIENT.secret).toString("hex"));
  }),
);

it.live("signs in through the browser that started it, once, without the session", () =>
  Effect.gen(function* () {
    const { started, page, browser, back, path } = yield* startSignIn();
    expect(Object.fromEntries(page.searchParams)).toMatchObject({
      response_type: "code",
      client_id: CLIENT.id,
      redirect_uri: `http://${server.host}/api/connections/callback`,
      scope: "read write",
      code_challenge_method: "S256",
      audience: "octo",
      prompt: "consent",
    });
    expect(back.origin).toBe(`http://${server.host}`);
    for (const attribute of ["HttpOnly", "SameSite=Lax", "Path=/"]) {
      expect(started.cookie).toContain(attribute);
    }

    const ends = [
      // A state that nobody gave out.
      yield* comeBack(path.replace(/state=[^&]+/, "state=guess"), { cookie: browser }),
      // The callback of MCP servers is another one.
      yield* comeBack(path.replace("connections", "mcp"), { cookie: browser.replace("-connections=", "-mcp=") }),
    ];
    expect(ends.map(({ signedIn, location }) => signedIn ?? location.searchParams.get("signIn"))).toEqual(
      ends.map(() => "unknown"),
    );
    // Who knows the address, but is not the browser: signed in to Loft or not.
    for (const headers of [{}, { cookie: session }, { cookie: `${browser.split("=")[0]}=guess` }]) {
      const shown = yield* comeBackElsewhere(server, path, headers);
      expect(shown).toContain("started this sign-in in another browser");
      expect(shellLinkIn(shown)).toBeUndefined();
    }
    expect((yield* all()).connections).toEqual([]);

    const { response, location, ...search } = yield* comeBack(path, { cookie: browser });
    expect(location.pathname).toBe("/connections");
    expect(search).toEqual({ section: "octo", signedIn: "done", connection: `loft/${host}-octocat` });
    expect(location.origin).toBe(`http://${server.host}`);
    expect(location.href).not.toContain("code");
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect((yield* all()).connections).toEqual([
      {
        ref: `loft/${host}-octocat`,
        service,
        address,
        method: oauth,
        login: "octocat",
        problem: null,
        app: (yield* all()).apps[0]?.id,
        lacks: [],
        scopes: ["read", "write"],
      },
    ]);
    expect(yield* read(`loft/${host}-octocat`)).toMatch(/^access-/);
    expect(octo.refreshes()).toBe(0);

    expect(yield* comeBack(path, { cookie: browser })).toMatchObject({ signedIn: "unknown" });
  }),
);

it.live("leads a browser that comes back for the desktop app to that, whose page alone can finish", () =>
  Effect.gen(function* () {
    octo.now.login = "from-shell";
    const { browser, path } = yield* startSignIn({ fromShell: true });
    const shown = yield* comeBackElsewhere(server, path, {});
    const link = shellLinkIn(shown) ?? "";
    expect(link).toMatch(new RegExp(`^loft://${server.host}/sign-in/service\\?code=[^&]+&state=[^&]+$`));
    expect(shown).toContain(`content="0;url=${link.replaceAll("&", "&amp;")}"`);
    // As often as somebody loads that page.
    expect(shellLinkIn(yield* comeBackElsewhere(server, path, {}))).toBe(link);
    const back = wayBackIn("service", link) ?? "";
    expect(shellLinkIn(yield* comeBackElsewhere(server, back, { cookie: session }))).toBe(link);
    expect(yield* comeBack(back, { cookie: browser })).toMatchObject({ signedIn: "done" });
    // It is over then, for everybody.
    expect(yield* comeBack(back, {})).toMatchObject({ signedIn: "unknown" });
  }),
);

it.live("comes back to the address of the proxy, over https", () =>
  Effect.gen(function* () {
    const origin = "https://loft.example.com";
    const behind = yield* machine.start({ LOFT_ORIGIN: origin }, { plugins: [octoPlugin(octo.origin)] });
    const headers = { host: "loft.example.com" };
    const own = cookieOf(yield* signIn(behind, PASSWORD, headers));
    octo.now.login = "proxied";
    const started = yield* behind.request("POST /api/connections/sign-in", {
      headers: { ...headers, cookie: own },
      body: { service, address, method: oauth, app: entered, name: null, zones, again: null, settings: "octo" },
    });
    expect(started.cookie).toMatch(/^__Host-loft-connections=.*Secure/);
    const page = new URL(decodeStarted(started.text).page);
    expect(page.searchParams.get("redirect_uri")).toBe(`${origin}/api/connections/callback`);
    const back = new URL(
      (yield* Effect.promise(() => fetch(page, { redirect: "manual" }))).headers.get("location") ?? "",
    );
    const answer = yield* Effect.promise(() =>
      Undici.request(`http://${behind.host}${back.pathname}${back.search}`, {
        headers: { ...headers, cookie: cookieOf(started) },
      }),
    );
    yield* Effect.promise(() => answer.body.dump());
    yield* behind.stop;
    const location = new URL(String(answer.headers["location"]));
    expect(location.origin).toBe(origin);
    expect(location.searchParams.get("signedIn")).toBe("done");
  }),
);

it.live("leads the browser back also where the sign-in that was begun cannot be read any more", () =>
  Effect.gen(function* () {
    const { path, browser } = yield* startSignIn();
    yield* machine.sql((sql) => sql`UPDATE sign_ins SET sealed = '\\x00'`);
    expect(yield* comeBack(path, { cookie: browser })).toMatchObject({ signedIn: "failed", settings: "keychain" });
  }),
);

const connect = (value: string, newId?: string) =>
  ask((loft) =>
    loft["connections.connect"]({
      ...(newId === undefined ? {} : { newId }),
      service,
      address,
      method: token,
      name: null,
      zones,
      again: null,
      value: { _tag: "Token", token: Redacted.make(value) },
    }),
  );

it.live("makes one connection of a request that comes again while the first one still asks the service", () =>
  Effect.gen(function* () {
    const count = (yield* all()).connections.length;
    const both = yield* Deferred.make<void>();
    let came = 0;
    octo.now.who = Effect.suspend(() => {
      came += 1;
      return Effect.andThen(came === 2 ? Deferred.succeed(both, undefined) : Effect.void, Deferred.await(both));
    });
    const newId = crypto.randomUUID();
    const [first, second] = yield* Effect.all([connect(PERSONAL_TOKEN, newId), connect(PERSONAL_TOKEN, newId)], {
      concurrency: "unbounded",
    });
    expect(second).toBe(first);
    expect((yield* all()).connections).toHaveLength(count + 1);
    yield* ask((loft) => loft["credentials.remove"]({ ref: first }));
  }),
);

it.live("opens several sites with one sign-in, or one with a name and a token", () =>
  Effect.gen(function* () {
    const sites = ServiceId.make("sites");
    const site = `${address}/site`;
    const app = yield* enterClient({ service: sites });
    // There is one page for all sites, and no client for each.
    expect(yield* failureOf(enterClient({ service: sites, address: site }))).toContain("signed in to at");
    octo.now.expiresIn = 1;
    const { ref, end } = yield* signInAs("ann", { service: sites, app });
    expect(end).toBe("done");
    octo.now.expiresIn = 3600;
    const opened = yield* askPlugin(server.host, { cookie: session }, "octo", OctoRpcs).pipe(
      Effect.flatMap((plugin) => plugin.sites({ ref })),
      Effect.scoped,
    );
    expect(opened).toEqual(["https://one.example", "https://two.example"]);
    const asked = octo.asked.findLast(({ path }) => path === "/token");
    expect(asked?.authorization).toMatch(/^Basic /);
    expect(asked?.form).not.toHaveProperty("client_secret");

    const login = yield* ask((loft) =>
      loft["connections.connect"]({
        service: sites,
        address: site,
        method: MethodId.make("login"),
        name: null,
        zones,
        again: null,
        value: { _tag: "Login", username: "ann@example.com", password: Redacted.make(PERSONAL_TOKEN) },
      }),
    );
    expect(login).toBe(`loft/${host}-site-ann-example.com`);
  }),
);

it.live("keeps what opens another site beside the account that there is, and renews that where it opens the same", () =>
  Effect.gen(function* () {
    const sites = ServiceId.make("sites");
    const { id: app } = yield* Effect.fromNullishOr((yield* all()).apps.find((one) => one.service === sites));
    const letInto = Effect.fnUntraced(function* (...open: ReadonlyArray<string>) {
      octo.now.sites = open;
      return yield* signInAs("bea", { service: sites, app });
    });
    const first = yield* letInto("https://three.example");
    const kept = yield* read(first.ref);
    const second = yield* letInto("https://four.example");
    expect([first, second]).toEqual([
      { ref: "loft/three.example-bea", end: "done" },
      { ref: "loft/four.example-bea", end: "done" },
    ]);
    expect(yield* read(first.ref)).toBe(kept);
    // With one more site it is still the same grant.
    expect(yield* letInto("https://four.example", "https://five.example")).toEqual(second);
    expect(yield* read(first.ref)).toBe(kept);
    // Nobody knows what this one opens, so it takes nobody's place.
    const unknown = yield* letInto();
    expect([first.ref, second.ref]).not.toContain(unknown.ref);
  }),
);

it.live("renews a token that ends once for all who read it, on two servers too", () =>
  Effect.gen(function* () {
    octo.now.expiresIn = 1;
    const { ref } = yield* signInAs("busy");
    octo.now.expiresIn = 3600;
    const mayAnswer = yield* Latch.make();
    octo.now.gave = mayAnswer.await;
    const other = yield* start();
    const before = octo.refreshes();
    const reading = yield* Effect.forkChild(
      Effect.forEach([server, other, server, other, server, other], (on) => read(ref, on), {
        concurrency: "unbounded",
      }),
    );
    const asked = Effect.sync(() => octo.refreshes() - before);
    yield* asked.pipe(waitUntil("a token to be asked for", (count) => count > 0));
    // The others come meanwhile, and wait for the same one.
    yield* asked.pipe(stays((count) => count === 1));
    yield* mayAnswer.open;
    const tokens = yield* Fiber.join(reading);
    yield* other.stop;
    expect(octo.refreshes() - before).toBe(1);
    expect(new Set(tokens).size).toBe(1);
    expect(octo.access.has(tokens[0] ?? "")).toBe(true);

    // With the next refresh token, which was kept too.
    yield* server.stop;
    server = yield* start();
    expect(yield* read(ref)).toBe(tokens[0]);
  }),
);

/** Another server had its turn to renew when it was killed. */
const killed = (ref: string) =>
  machine.sql(
    (sql) => sql`
      UPDATE credentials SET renewal = gen_random_uuid(), renewal_until = ${databaseNow} + interval '1 second'
      WHERE name = ${ref.slice("loft/".length)}
    `,
  );

it.live("goes on after a server was killed in the middle of a renewal", () =>
  Effect.gen(function* () {
    octo.now.expiresIn = 1;
    const [unsent, lost] = [yield* signInAs("unsent"), yield* signInAs("lost")];
    const tokenOf = (login: string) => [...octo.refresh].find(([, grant]) => grant.login === login)?.[0] ?? "";
    // It had not asked yet: the refresh token is as good as before.
    yield* killed(unsent.ref);
    // It had asked, and the answer died with it.
    octo.spend(tokenOf("lost"));
    yield* killed(lost.ref);
    octo.now.expiresIn = 3600;
    const [first, second] = yield* Effect.all([read(unsent.ref), read(lost.ref)], { concurrency: "unbounded" });
    expect(first).toMatch(/^access-/);
    expect(second).toContain("Sign in again");
    expect((yield* connectionOf(lost.ref))?.problem).toContain("Sign in again");
  }),
);

/** An app of a person's own beside the usual one, which the service knows as well. */
const OTHER = { clientId: "loft-of-ann", secret: "another/secret" };
const createApp = (more: Partial<NewOAuthApp> = {}, newId?: string) =>
  ask((loft) =>
    loft["connections.createApp"]({
      ...(newId === undefined ? {} : { newId }),
      name: "Ann's",
      service,
      address,
      clientId: OTHER.clientId,
      secret: Redacted.make(OTHER.secret),
      ...more,
    }),
  );
const removeApp = (id: OAuthAppId) => ask((loft) => loft["connections.removeApp"]({ id }));
const appOf = Effect.fnUntraced(function* (ref: string) {
  const { apps } = yield* all();
  const by = (yield* connectionOf(ref))?.app;
  return apps.find(({ id }) => id === by)?.name;
});

it.live("has several apps at one address, and renews each account by the one that it was signed in by", () =>
  Effect.gen(function* () {
    octo.now.others.set(OTHER.clientId, OTHER.secret);
    const newId = crypto.randomUUID();
    const app = yield* createApp({}, newId);
    // Sent twice, it is made once. Under another name it is still the same app to the service.
    expect(yield* createApp({}, newId)).toBe(app);
    expect(yield* failureOf(createApp({ name: "Once more" }))).toContain("already");
    expect(yield* failureOf(createApp({ clientId: "third" }))).toContain("An OAuth app called Ann's");

    octo.now.expiresIn = 1;
    const usual = yield* signInAs("shared");
    const own = yield* signInAs("shared", { app });
    octo.now.expiresIn = 3600;
    // The same person by two apps is two accounts, as each has rights and an end of its own.
    expect(own).toEqual({ ref: `${usual.ref}-2`, end: "done" });
    expect(yield* appOf(own.ref)).toBe("Ann's");
    expect(yield* appOf(usual.ref)).toBe(`Octo · ${new URL(address).host}`);
    aSecondLater();
    expect(yield* read(own.ref)).toMatch(/^access-/);
    expect(yield* read(usual.ref)).toMatch(/^access-/);
    const renewing = octo.asked.filter(({ form }) => form["grant_type"] === "refresh_token").slice(-2);
    expect(renewing.map(({ form }) => form["client_id"])).toEqual([OTHER.clientId, CLIENT.id]);
    // Again by the same app is the same account.
    expect(yield* signInAs("shared", { app })).toEqual(own);
  }),
);

it.live("gives an app another name and another secret, and says who is signed in by it", () =>
  Effect.gen(function* () {
    const app = (yield* all()).apps.find(({ clientId }) => clientId === OTHER.clientId);
    const id = app?.id ?? OAuthAppId.make(crypto.randomUUID());
    const change = (more: { readonly name?: string; readonly secret?: Redacted.Redacted }) =>
      ask((loft) => loft["connections.changeApp"]({ id, ...more }));
    expect(yield* failureOf(change({ name: `Octo · ${new URL(address).host}` }))).toContain("already");
    yield* change({ name: "Ann's own" });

    octo.now.expiresIn = 1;
    const { ref } = yield* signInAs("moved", { app: id });
    octo.now.expiresIn = 3600;
    aSecondLater();
    octo.now.others.set(OTHER.clientId, "newer/secret");
    expect(yield* read(ref)).toContain("no longer accepts the secret of this OAuth app");
    yield* change({ secret: Redacted.make("newer/secret") });
    expect(yield* read(ref)).toMatch(/^access-/);
    expect(yield* appOf(ref)).toBe("Ann's own");

    const { secrets } = yield* ask((loft) => loft["secrets.list"]());
    const shown = secrets.find((one) => one.id === oauthAppSecretId(id));
    expect(shown).toMatchObject({ kind: "oauthClient", name: "Ann's own" });
    expect(shown?.users.map(({ name, needsIt }) => [name, needsIt])).toEqual([
      ["moved", true],
      ["shared", true],
    ]);
    expect(JSON.stringify([secrets, yield* all()])).not.toContain("newer/secret");
  }),
);

it.live("removes an app, whose accounts go on until their tokens end, and are renewed once it is there again", () =>
  Effect.gen(function* () {
    const id = (yield* all()).apps.find(({ clientId }) => clientId === OTHER.clientId)?.id;
    octo.now.expiresIn = 1;
    const { ref } = yield* signInAs("left", id === undefined ? {} : { app: id });
    octo.now.expiresIn = 3600;
    aSecondLater();
    yield* removeApp(id ?? OAuthAppId.make(crypto.randomUUID()));
    expect(yield* read(ref)).toContain("no longer exists");
    // Nobody has to sign in again for that.
    expect(yield* connectionOf(ref)).toMatchObject({ app: null, problem: null });
    // The other app stays, for its own.
    expect((yield* all()).apps.map(({ clientId }) => clientId)).toContain(CLIENT.id);
    octo.now.others.set(OTHER.clientId, OTHER.secret);
    yield* createApp();
    expect(yield* read(ref)).toMatch(/^access-/);
    expect(yield* appOf(ref)).toBe("Ann's");
  }),
);

it.live("comes back to the thread whose agent asked for it", () =>
  Effect.gen(function* () {
    octo.now.login = "asked";
    const { path, browser } = yield* startSignIn({ threadId: ThreadId.make("0a1b2c3d-0000-4000-8000-000000000000") });
    const { location, signedIn, connection, settings } = yield* comeBack(path, { cookie: browser });
    expect(location.pathname).toBe("/threads/0a1b2c3d-0000-4000-8000-000000000000");
    expect([signedIn, settings]).toEqual(["done", undefined]);
    expect(connection).toMatch(/^loft\//);
  }),
);
it.effect("finishes for who has the app open still, with the address that they were led to", () =>
  Effect.gen(function* () {
    const { browser, back } = yield* startSignIn();
    const finish = (cookie: string) =>
      server.request("POST /api/connections/sign-in/finish", {
        headers: { cookie },
        body: { kind: "service", came: back.searchParams.toString() },
      });
    expect((yield* finish(browser)).status).toBe(401);
    expect(JSON.parse((yield* finish(session)).text)).toEqual({ end: "unknown", connection: null });
    const { connections } = yield* all();
    const [known] = connections;
    const done = JSON.parse((yield* finish(`${session}; ${browser}`)).text);
    expect(done).toEqual({ end: "done", connection: expect.any(String) });
    expect((yield* all()).connections.map(({ ref }) => ref)).toContain(done.connection);
    expect(known === undefined || connections.length > 0).toBe(true);
  }),
);
