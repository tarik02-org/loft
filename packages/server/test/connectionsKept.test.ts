import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { MethodId, ServiceAddress, ServiceId } from "@loft/domain/Connection";
import type { NewOAuthApp, OtherService, StartSignIn } from "@loft/domain/Connection";
import { credentialRefOf } from "@loft/domain/Credential";
import type { CredentialRef } from "@loft/domain/Credential";
import { ThreadId } from "@loft/domain/Thread";
import { ZoneId } from "@loft/domain/Zone";
import { NO_ZONE, onlyIn } from "@loft/domain/Zones";
import { expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as HttpClient from "effect/http/HttpClient";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Scope from "effect/Scope";
import * as TestClock from "effect/testing/TestClock";

import { Changes } from "../src/changes/Changes.ts";
import { Connections } from "../src/credentials/Connections.ts";
import type { Arrived } from "../src/credentials/Connections.ts";
import { makeConnections } from "../src/credentials/ConnectionsLive.ts";
import { ConnectionStoreTest } from "../src/credentials/ConnectionStoreTest.ts";
import { Credentials } from "../src/credentials/Credentials.ts";
import { OAuthAppsTest } from "../src/credentials/OAuthAppsTest.ts";
import { makeSignInStoreTest } from "../src/credentials/SignInStoreTest.ts";
import { NoRedirects } from "../src/site/askOnce.ts";
import { CLIENT, describedAt, PERSONAL_TOKEN, startService } from "./support/fakes/serviceServer.ts";
import { credentialsHere } from "./support/kits/credentialsHere.ts";
import { ORIGIN } from "./support/kits/siteHere.ts";

const OCTO = ServiceId.make("octo");
const [OAUTH, TOKEN] = [MethodId.make("oauth"), MethodId.make("token")];
const [HARBOUR, SHORE] = [ZoneId.make("harbour"), ZoneId.make("shore")];
const disagree = () => Effect.fail("no" as const);
const OTHER = { clientId: "loft-of-ann", secret: "another/secret" };

/** Loft beside a service that checks what the specifications say, with an app there to sign in by. */
const makeHere = Effect.gen(function* () {
  const octo = yield* startService();
  const http = Context.get(yield* Layer.build(NoRedirects), HttpClient.HttpClient);
  const context = yield* Layer.build(
    Layer.effect(Connections, makeConnections(makeSignInStoreTest())).pipe(
      Layer.provideMerge(ConnectionStoreTest),
      Layer.provideMerge(credentialsHere({ zones: new Set([HARBOUR, SHORE]), apps: OAuthAppsTest, http })),
      Layer.provideMerge(
        Layer.mergeAll(NodeCrypto.layer, Layer.mock(Changes, { server: "here", tell: () => Effect.void })),
      ),
    ),
  );
  const [connections, credentials] = [Context.get(context, Connections), Context.get(context, Credentials)];
  const address = ServiceAddress.make(octo.origin);
  const describing = yield* Scope.make();
  yield* Scope.provide(connections.describe(describedAt(octo.origin)), describing);
  const createApp = (more: Partial<NewOAuthApp> = {}, newId?: string) =>
    connections.createApp(
      { name: null, service: OCTO, address, clientId: CLIENT.id, secret: Redacted.make(CLIENT.secret), ...more },
      newId,
    );
  const app = yield* createApp();

  /** Begins, and goes to the page as a browser does, up to the way back. */
  const begin = Effect.fnUntraced(function* (
    more: Partial<StartSignIn> = {},
    browser?: string | { readonly threadId: ThreadId },
  ) {
    const wanted = { service: OCTO, address, method: OAUTH, app, name: null, zones: onlyIn(HARBOUR), again: null };
    const started = yield* connections.start(
      { ...wanted, settings: "connections", ...more },
      { origin: ORIGIN, browser },
    );
    const response = yield* Effect.promise(() => fetch(started.page, { redirect: "manual" }));
    const back = new URL(response.headers.get("location") ?? "");
    return { ...started, asked: new URL(started.page).searchParams, back, came: back.searchParams };
  });
  const signIn = Effect.fnUntraced(function* (login: string, more?: Partial<StartSignIn>) {
    octo.now.login = login;
    const { came, browser } = yield* begin(more);
    const { end, ref } = yield* connections.finish(came, browser);
    return { end, ref: ref ?? credentialRefOf("none") };
  });
  return {
    octo,
    connections,
    credentials,
    address,
    /** What the names of its accounts begin with. */
    host: new URL(address).host.replace(":", "-"),
    app,
    createApp,
    begin,
    signIn,
    /** Has nobody know the service any more, as when its plugin is off. */
    turnOff: Scope.close(describing, Exit.void),
    connect: (token: string, newId?: string) =>
      connections.connect(
        {
          service: OCTO,
          address,
          method: TOKEN,
          name: null,
          zones: onlyIn(HARBOUR),
          again: null,
          value: { _tag: "Token", token: Redacted.make(token) },
        },
        newId,
      ),
    refs: Effect.map(connections.all, ({ connections: every }) => every.map(({ ref }) => ref)),
    tokenOf: (ref: CredentialRef) =>
      Effect.map(credentials.read(ref), (value) =>
        value._tag === "OAuth" ? Redacted.value(value.accessToken) : undefined,
      ),
  };
});

it.effect("signs in through the browser that started it, once, and keeps what the service gave", () =>
  Effect.gen(function* () {
    const { address, app, begin, connections, host, octo, refs, tokenOf } = yield* makeHere;
    const { asked, browser, came, leadsBack } = yield* begin();
    expect(Object.fromEntries(asked)).toMatchObject({
      response_type: "code",
      client_id: CLIENT.id,
      redirect_uri: `${ORIGIN}/api/connections/callback`,
      scope: "read write",
      code_challenge_method: "S256",
      audience: "octo",
    });
    expect(leadsBack).toBe(true);
    const guess = new URLSearchParams([...came, ["state", "guess"]].slice(-2));
    const unknown = { end: "unknown", ref: null };
    // Who knows the address, but is not the browser, takes nothing from the right one.
    expect(yield* connections.finish(came, undefined)).toMatchObject(unknown);
    expect(yield* connections.finish(came, "another")).toMatchObject(unknown);
    expect(yield* connections.finish(guess, browser)).toMatchObject(unknown);
    expect(yield* refs).toEqual([]);

    const ref = credentialRefOf(`${host}-octocat`);
    expect(yield* connections.finish(came, browser)).toMatchObject({ end: "done", settings: "connections", ref });
    expect(yield* connections.get(ref)).toEqual({
      ref,
      service: OCTO,
      address,
      method: OAUTH,
      login: "octocat",
      problem: null,
      app,
      lacks: [],
      scopes: ["read", "write"],
    });
    expect(octo.access.has((yield* tokenOf(ref)) ?? "")).toBe(true);
    expect(yield* connections.finish(came, browser)).toMatchObject(unknown);
  }),
);

it.effect("is over after an hour, and several may go on in one browser", () =>
  Effect.gen(function* () {
    const { begin, connections } = yield* makeHere;
    const first = yield* begin();
    yield* TestClock.adjust("40 minutes");
    const second = yield* begin({}, first.browser);
    expect(second.browser).toBe(first.browser);
    yield* TestClock.adjust("21 minutes");
    expect(yield* connections.finish(first.came, first.browser)).toMatchObject({ end: "unknown" });
    expect(yield* connections.finish(second.came, second.browser)).toMatchObject({ end: "done" });
  }),
);

it.effect("says why a sign-in did not work, and leaves all as it was", () =>
  Effect.gen(function* () {
    const { app, begin, connections, octo, refs, signIn } = yield* makeHere;
    octo.now.denies = true;
    expect(yield* signIn("octocat")).toMatchObject({ end: "denied" });
    octo.now.denies = false;
    octo.now.secret = "another";
    expect(yield* signIn("octocat")).toMatchObject({ end: "client" });
    octo.now.secret = CLIENT.secret;
    // Its secrets stay with it: another address is not followed.
    const elsewhere = yield* startService();
    octo.now.token = () => new Response(null, { status: 307, headers: { location: `${elsewhere.origin}/token` } });
    expect(yield* signIn("octocat")).toMatchObject({ end: "failed" });
    expect(elsewhere.asked).toEqual([]);
    octo.now.token = undefined;
    const { browser, came } = yield* begin();
    yield* connections.removeApp(app);
    expect(yield* connections.finish(came, browser)).toMatchObject({ end: "client" });
    expect(yield* refs).toEqual([]);
  }),
);

it.effect("tells accounts of one service apart, and lets nobody else take the place of one", () =>
  Effect.gen(function* () {
    const { connections, host, octo, refs, signIn, tokenOf } = yield* makeHere;
    const first = yield* signIn("octocat");
    const second = yield* signIn("Hubot Smith");
    expect([first.ref, second.ref]).toEqual([`loft/${host}-octocat`, `loft/${host}-hubot-smith`]);
    const before = yield* tokenOf(first.ref);
    expect(yield* signIn("octocat")).toEqual({ ref: first.ref, end: "done" });
    const kept = yield* tokenOf(first.ref);
    expect(kept).not.toBe(before);
    expect(yield* refs).toHaveLength(2);

    expect(yield* signIn("Hubot Smith", { again: first.ref })).toEqual({ ref: first.ref, end: "other" });
    // Nor does anybody who is not told: it may be another one.
    octo.now.who = Effect.sync(() => new Response(null, { status: 403 }));
    expect(yield* signIn("Hubot Smith", { again: first.ref })).toEqual({ ref: first.ref, end: "failed" });
    expect(yield* tokenOf(first.ref)).toBe(kept);
    expect(yield* connections.get(first.ref)).toMatchObject({ login: "octocat" });
    // Without one to take the place of, it is an account of its own each time.
    const nameless = [yield* signIn("x"), yield* signIn("x")];
    expect(nameless.map(({ ref }) => ref)).toEqual([`loft/${host}`, `loft/${host}-2`]);
  }),
);

it.effect("adds the zone that an account is signed in for once more, and takes it out of none", () =>
  Effect.gen(function* () {
    const { credentials, signIn } = yield* makeHere;
    const { ref } = yield* signIn("mia");
    const zones = Effect.map(credentials.list, (all) => all.find((one) => one.ref === ref)?.zones);
    expect(yield* signIn("mia", { zones: onlyIn(SHORE) })).toEqual({ ref, end: "done" });
    expect(yield* zones).toEqual(onlyIn(HARBOUR, SHORE));
    // Who signs in again to one of the list was asked for no zone.
    yield* credentials.write({ ref, description: "", zones: onlyIn(HARBOUR) }, undefined);
    yield* signIn("mia", { zones: onlyIn(SHORE), again: ref });
    expect(yield* zones).toEqual(onlyIn(HARBOUR));
  }),
);

it.effect("signs in with a token that the service takes, and makes one connection for the same request", () =>
  Effect.gen(function* () {
    const { connect, connections, host, refs } = yield* makeHere;
    expect(yield* Effect.flip(connect("made-up"))).toMatchObject({
      reason: { _tag: "Invalid" },
      detail: expect.stringContaining("doesn't accept it"),
    });
    const ref = yield* connect(PERSONAL_TOKEN);
    expect(yield* connections.get(ref)).toMatchObject({ login: "octocat", method: TOKEN, problem: null, app: null });
    // A second token is another connection, as people have several for different things.
    const newId = crypto.randomUUID();
    expect(yield* connect(PERSONAL_TOKEN, newId)).toBe(`loft/${host}-octocat-2`);
    expect(yield* connect(PERSONAL_TOKEN, newId)).toBe(`loft/${host}-octocat-2`);
    expect(yield* refs).toHaveLength(2);
  }),
);

it.effect("has several apps at one address, each with its name, its secret and its accounts", () =>
  Effect.gen(function* () {
    const { app, connections, createApp, octo, signIn } = yield* makeHere;
    octo.now.others.set(OTHER.clientId, OTHER.secret);
    const ann = { clientId: OTHER.clientId, secret: Redacted.make(OTHER.secret), name: "Ann's" };
    expect(yield* Effect.flip(createApp({ clientId: "third", secret: null }))).toMatchObject({
      reason: { _tag: "Invalid" },
    });
    const newId = crypto.randomUUID();
    const own = yield* createApp(ann, newId);
    expect(yield* connections.appMadeAs(newId)).toBe(own);
    expect(yield* Effect.flip(createApp({ clientId: "third", name: "Ann's" }))).toMatchObject({
      reason: { _tag: "NameTaken" },
    });
    yield* createApp({ clientId: "third" });
    const usually = `Octo · ${new URL(octo.origin).host}`;
    expect((yield* connections.all).apps.map(({ name }) => name)).toEqual([usually, "Ann's", `${usually}-2`]);
    expect(yield* Effect.flip(connections.changeApp({ id: own, name: usually }))).toMatchObject({
      reason: { _tag: "NameTaken" },
    });

    // The same person by two apps is two accounts, as each has rights and an end of its own.
    const [usual, second] = [yield* signIn("shared"), yield* signIn("shared", { app: own })];
    expect(second.ref).toBe(`${usual.ref}-2`);
    expect(yield* signIn("shared", { app: own })).toEqual(second);
    const byApp = Effect.map(connections.all, (all) => all.connections.map((one) => one.app));
    expect(yield* byApp).toEqual([app, own]);
    yield* connections.removeApp(own);
    // Nobody has to sign in again for that.
    expect(yield* connections.get(second.ref)).toMatchObject({ app: null, problem: null });
  }),
);

it.effect("comes back elsewhere by an app with an address of its own", () =>
  Effect.gen(function* () {
    const { app, begin, connections } = yield* makeHere;
    const callback = "https://elsewhere.example/back";
    yield* connections.changeApp({ id: app, callback });
    const { asked, back, browser, came, leadsBack } = yield* begin();
    expect([leadsBack, asked.get("redirect_uri"), back.href.startsWith(callback)]).toEqual([false, callback, true]);
    expect(yield* connections.finish(came, browser)).toMatchObject({ end: "done" });
  }),
);

it.effect("refuses early what could not be kept in the end", () =>
  Effect.gen(function* () {
    const { app, address, begin, connect, connections, credentials, signIn } = yield* makeHere;
    yield* credentials.create(
      { ref: credentialRefOf("taken"), description: "", zones: NO_ZONE },
      { _tag: "Secret", value: Redacted.make("x") },
    );
    const elsewhere = ServiceAddress.make("https://octo.example");
    const { ref } = yield* signIn("octocat");
    const refused = [
      yield* Effect.flip(begin({ name: "taken" })),
      yield* Effect.flip(begin({ again: credentialRefOf("taken") })),
      yield* Effect.flip(begin({ address: elsewhere })),
      yield* Effect.flip(begin({ method: TOKEN })),
      yield* Effect.flip(begin({ method: MethodId.make("none") })),
      yield* Effect.flip(
        connections.createApp({
          name: null,
          service: OCTO,
          address: elsewhere,
          clientId: "x",
          secret: Redacted.make("x"),
        }),
      ),
    ];
    expect(refused).toMatchObject([
      { reason: { _tag: "NameTaken" } },
      { _tag: "NotFound", entity: "Credential" },
      { reason: { _tag: "Invalid" }, detail: `Octo is signed in to at ${address}, and not at ${elsewhere}` },
      { reason: { _tag: "Invalid" } },
      { _tag: "NotFound", entity: "Service" },
      { reason: { _tag: "Invalid" } },
    ]);
    yield* connections.removeApp(app);
    expect(yield* Effect.flip(begin())).toMatchObject({ detail: expect.stringContaining("There's no OAuth app") });
    // An account stays without them, also while nobody knows its service.
    expect(yield* connections.get(ref)).toMatchObject({ problem: null });
    expect(yield* connect(PERSONAL_TOKEN)).toBeDefined();
  }),
);

it.effect("keeps connections while nobody knows their service, and begins none", () =>
  Effect.gen(function* () {
    const { begin, connections, credentials, signIn, turnOff } = yield* makeHere;
    const { ref } = yield* signIn("leaving");
    const begun = yield* begin();
    yield* turnOff;
    expect((yield* connections.all).services).toEqual([]);
    expect(yield* connections.get(ref)).toMatchObject({ problem: null });
    expect(yield* Effect.flip(begin())).toMatchObject({ _tag: "NotFound", entity: "Service" });
    expect(yield* connections.finish(begun.came, begun.browser)).toMatchObject({ end: "failed" });
    yield* credentials.remove(ref);
    expect(yield* connections.get(ref)).toBeUndefined();
  }),
);

it.effect("asks for what an account was asked for before, and says what it lacks by now", () =>
  Effect.gen(function* () {
    const { address, begin, connections, signIn, turnOff } = yield* makeHere;
    const { ref } = yield* signIn("narrow", { scopes: ["admin"] });
    expect(yield* connections.get(ref)).toMatchObject({ scopes: ["read", "write", "admin"], lacks: [] });
    // Or who signs in once more would lose what somebody needs.
    expect((yield* begin()).asked.get("scope")).toBe("read write admin");
    yield* turnOff;
    yield* connections.describe(describedAt(address, "octo", ["read", "write", "hooks"]));
    expect(yield* connections.get(ref)).toMatchObject({ lacks: ["hooks"], problem: null });
    expect(yield* signIn("narrow", { again: ref })).toEqual({ ref, end: "done" });
    expect(yield* connections.get(ref)).toMatchObject({ lacks: [] });
  }),
);

it.effect("lets the agent of a thread finish what it began, once the person has agreed to the account", () =>
  Effect.gen(function* () {
    const { address, begin, connections, host, octo, refs } = yield* makeHere;
    const [mine, other] = [ThreadId.make("mine"), ThreadId.make("other")];
    const arrived: Array<Arrived> = [];
    const agree = (one: Arrived) => Effect.sync(() => void arrived.push(one));
    octo.now.login = "agents";
    const declined = yield* begin({}, { threadId: mine });
    expect(yield* connections.finish(declined.came, declined.browser)).toMatchObject({ end: "unknown" });
    const over = "This sign-in is over, or was not begun in this conversation. Begin it again";
    expect(yield* Effect.flip(connections.finishFor(other, declined.came, agree))).toMatchObject({ detail: over });
    expect(yield* Effect.flip(connections.finishFor(mine, declined.came, disagree))).toBe("no");
    expect([yield* refs, arrived]).toEqual([[], []]);
    expect(yield* Effect.flip(connections.finishFor(mine, declined.came, agree))).toMatchObject({ detail: over });

    const { came } = yield* begin({}, { threadId: mine });
    const ref = credentialRefOf(`${host}-agents`);
    expect(yield* connections.finishFor(mine, came, agree)).toEqual({ ref, login: "agents", service: "Octo" });
    expect(arrived).toEqual([
      { ref, service: "Octo", address, login: "agents", scopes: ["read", "write"], zones: onlyIn(HARBOUR) },
    ]);
    expect(yield* refs).toEqual([ref]);
  }),
);

it.effect("signs in to a service that a person described, whose addresses nobody can change below its secrets", () =>
  Effect.gen(function* () {
    const { app: usual, begin, connections, createApp, octo, signIn } = yield* makeHere;
    const other: OtherService = {
      name: "Harbour",
      authorize: `${octo.origin}/authorize`,
      token: `${octo.origin}/token`,
      scopes: [],
      pkce: true,
      secretIn: "post",
      who: { at: `${octo.origin}/me`, field: "login" },
    };
    const shown = Effect.map(connections.all, ({ services }) => services.map(({ name }) => name));
    const service = yield* connections.saveService(other);
    // It is shown once something uses it.
    expect(yield* shown).toEqual(["Octo"]);
    const app = yield* createApp({ service: service.id });
    expect(yield* shown).toEqual(["Octo", "Harbour"]);
    const { ref, end } = yield* signIn("mira", { service: service.id, app });
    expect([end, ref]).toEqual(["done", "loft/harbour-mira"]);
    // An app and an account are of one service, also where another one has the same address.
    expect(yield* Effect.flip(begin({ service: service.id, app: usual }))).toMatchObject({
      reason: { _tag: "Invalid" },
      detail: expect.stringContaining("This app is of"),
    });
    expect(yield* Effect.flip(begin({ again: ref }))).toMatchObject({
      reason: { _tag: "Invalid" },
      detail: `${ref} is of another service`,
    });
    expect((yield* connections.saveService({ ...other, scopes: ["read"] })).id).toBe(service.id);
    const elsewhere = { ...other, token: "https://evil.example/token" };
    expect(yield* Effect.flip(connections.saveService(elsewhere))).toMatchObject({ reason: { _tag: "NameTaken" } });
    expect((yield* connections.saveService({ ...elsewhere, name: "Another" })).id).not.toBe(service.id);
    expect((yield* connections.saveService({ ...other, name: "The harbour" })).id).toBe(service.id);
    expect(yield* connections.placeOf(`${octo.origin}/token`)).toMatchObject({ address: octo.origin });
    expect(yield* connections.placeOf("https://evil.example/token")).toBeUndefined();
  }),
);
