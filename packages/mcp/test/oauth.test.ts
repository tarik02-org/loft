import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import { expect, it } from "@effect/vitest";

import { McpSignInNeeded } from "../src/McpError.ts";
import {
  McpGrant,
  McpPendingSignIn,
  authorizeWith,
  clientMetadata,
  findSignIn,
  finishSignIn,
  startSignIn,
} from "../src/McpOAuth.ts";
import type { McpGrantStore, McpStartOptions } from "../src/McpOAuth.ts";
import { startAuthServer, startProtectedServer, visit } from "../src/testing/authServer.ts";
import { connect, done } from "../src/testing/harness.ts";

const privateHosts = ["127.0.0.1"];
const encodeSignIn = Schema.encodeSync(Schema.fromJsonString(McpPendingSignIn));
const decodeSignIn = Schema.decodeSync(Schema.fromJsonString(McpPendingSignIn));
const encodeGrant = Schema.encodeSync(Schema.fromJsonString(McpGrant));
const decodeGrant = Schema.decodeSync(Schema.fromJsonString(McpGrant));

const common = {
  redirectUrl: "https://loft.example/callback",
  clientName: "Loft",
  clientMetadataUrl: null,
  privateHosts,
};

const accessTokenOf = (grant: McpGrant | null) => (grant === null ? null : Redacted.value(grant.accessToken));

/** Keeps the grant as JSON, as a database would. */
const memoryStore = (first: McpGrant | null) => {
  let text = first === null ? null : encodeGrant(first);
  const read = Effect.sync(() => (text === null ? null : decodeGrant(text)));
  const lock = Semaphore.makeUnsafe(1);
  const store: McpGrantStore = {
    read,
    modify: (change) =>
      read.pipe(
        Effect.flatMap(change),
        Effect.tap((grant) =>
          Effect.sync(() => {
            text = grant === null ? null : encodeGrant(grant);
          }),
        ),
        // A refresh token that was used and not stored is lost.
        Effect.uninterruptible,
        Semaphore.withPermit(lock),
      ),
  };
  return { current: () => (text === null ? null : decodeGrant(text)), store };
};

const signIn = Effect.fnUntraced(function* (options: Partial<McpStartOptions> & { readonly serverUrl: string }) {
  const started = yield* startSignIn({ ...common, ...options });
  const callback = yield* visit(started.url);
  // Another process finishes it, so all it needs goes through JSON.
  const grant = yield* finishSignIn({
    signIn: decodeSignIn(encodeSignIn(started.signIn)),
    callback,
    privateHosts,
  });
  return { page: new URL(started.url).searchParams, grant };
});

const neededOf = <R>(effect: Effect.Effect<unknown, unknown, R>) =>
  Effect.map(Effect.flip(effect), (error) => {
    if (!(error instanceof McpSignInNeeded)) {
      throw new Error("no sign-in is needed", { cause: error });
    }
    return error;
  });

it.live("signs in from the server's refusal to a token that works", () =>
  Effect.gen(function* () {
    const auth = yield* startAuthServer();
    const serverUrl = yield* startProtectedServer(auth);
    const needed = yield* neededOf(connect(serverUrl));
    expect(needed).toMatchObject({
      reason: "Unauthorized",
      scope: "read",
      resourceMetadataUrl: `${serverUrl}/meta`,
    });

    const { page, grant } = yield* signIn({ serverUrl, needed });
    expect(page.get("code_challenge_method")).toBe("S256");
    expect(page.get("resource")).toBe(`${serverUrl}/`);
    expect(page.get("scope")).toBe("read offline_access");
    expect(grant.client).toMatchObject({ issuer: auth.origin, id: "client-1" });

    const authorization = authorizeWith({ store: memoryStore(grant).store, privateHosts });
    const connection = yield* connect(serverUrl, { authorization });
    expect((yield* connection.tools).tools.length).toBeGreaterThan(0);
  }),
);

it.live("asks for more scopes when a tool wants them, and keeps those there were", () =>
  Effect.gen(function* () {
    const auth = yield* startAuthServer();
    const serverUrl = yield* startProtectedServer(auth);
    const first = yield* signIn({ serverUrl });
    const { store } = memoryStore(first.grant);
    const authorization = authorizeWith({ store, privateHosts });
    const connection = yield* connect(serverUrl, { authorization });
    const needed = yield* neededOf(connection.callTool("add", { a: 1, b: 2 }));
    expect(needed).toMatchObject({ reason: "Scope", scope: "write" });

    const second = yield* signIn({ serverUrl, needed, previous: first.grant });
    expect(new Set(second.page.get("scope")?.split(" "))).toEqual(new Set(["read", "write", "offline_access"]));
    expect(auth.seen.registrations).toBe(1);
    yield* store.modify(() => Effect.succeed(second.grant));
    expect(done(yield* connection.callTool("add", { a: 1, b: 2 })).structured).toEqual({ sum: 3 });
  }),
);

it.live("renews a refused token once, though many requests need it at the same time", () =>
  Effect.gen(function* () {
    const auth = yield* startAuthServer();
    const serverUrl = yield* startProtectedServer(auth);
    const { grant } = yield* signIn({ serverUrl });
    const memory = memoryStore(grant);
    const connection = yield* connect(serverUrl, {
      authorization: authorizeWith({ store: memory.store, privateHosts }),
    });
    auth.access.clear();
    yield* Effect.all(
      Array.from({ length: 8 }, () => connection.tools),
      { concurrency: "unbounded" },
    );
    expect(auth.seen.refreshes).toBe(1);
    expect(accessTokenOf(memory.current())).not.toBe(accessTokenOf(grant));
    expect(memory.current()?.scope).toBe(grant.scope);
  }),
);

it.live("renews a token before it ends", () =>
  Effect.gen(function* () {
    const auth = yield* startAuthServer({ expiresIn: 5 });
    const serverUrl = yield* startProtectedServer(auth);
    const { grant } = yield* signIn({ serverUrl });
    yield* connect(serverUrl, { authorization: authorizeWith({ store: memoryStore(grant).store, privateHosts }) });
    expect(auth.seen.refreshes).toBeGreaterThan(0);
  }),
);

it.live("asks to sign in again when the token cannot be renewed, but not when the server is away", () =>
  Effect.gen(function* () {
    const auth = yield* startAuthServer();
    const serverUrl = yield* startProtectedServer(auth);
    const { grant } = yield* signIn({ serverUrl });
    auth.access.clear();
    auth.refresh.clear();
    const memory = memoryStore(grant);
    const authorization = authorizeWith({ store: memory.store, privateHosts });
    expect(yield* neededOf(connect(serverUrl, { authorization }))).toMatchObject({ scope: "read" });
    expect(memory.current()?.client.id).toBe(grant.client.id);
    // The token that failed is not tried again.
    yield* neededOf(connect(serverUrl, { authorization }));
    expect(auth.seen.refreshes).toBe(1);

    const away = memoryStore({ ...grant, client: { ...grant.client, issuer: "http://127.0.0.1:1" } });
    const other = authorizeWith({ store: away.store, privateHosts });
    expect(yield* Effect.flip(connect(serverUrl, { authorization: other }))).toMatchObject({
      _tag: "McpUnreachable",
    });
    expect(away.current()?.refreshToken).not.toBeNull();
  }),
);

it.live("registers by the address of a document where the server takes one", () =>
  Effect.gen(function* () {
    const auth = yield* startAuthServer({ takesDocuments: true });
    const serverUrl = yield* startProtectedServer(auth);
    const clientMetadataUrl = "https://loft.example/client.json";
    const { grant } = yield* signIn({ serverUrl, clientMetadataUrl });
    expect(grant.client).toMatchObject({ id: clientMetadataUrl, secret: null });
    expect(auth.seen.registrations).toBe(0);
    expect(clientMetadata({ ...common, clientMetadataUrl })).toMatchObject({
      client_id: clientMetadataUrl,
      redirect_uris: [common.redirectUrl],
    });
  }),
);

it.live("uses a client the person registered, and gives its secret to no other server", () =>
  Effect.gen(function* () {
    const auth = yield* startAuthServer({ registers: false });
    const serverUrl = yield* startProtectedServer(auth);
    expect(yield* Effect.flip(signIn({ serverUrl }))).toMatchObject({
      _tag: "McpSignInFailed",
      reason: "ClientNeeded",
    });
    auth.clients.set("mine", { secret: "hush", redirectUris: [common.redirectUrl] });
    const registered = { id: "mine", secret: Redacted.make("hush") };
    const { grant } = yield* signIn({ serverUrl, registered: { ...registered, issuer: auth.origin } });
    expect(grant.client.id).toBe("mine");
    const error = yield* Effect.flip(
      signIn({ serverUrl, registered: { ...registered, issuer: "https://auth.example" } }),
    );
    expect(error).toMatchObject({ _tag: "McpSignInFailed", reason: "Mismatch" });
  }),
);

it.live("takes only the callback of its own sign-in and its own server", () =>
  Effect.gen(function* () {
    const auth = yield* startAuthServer();
    const serverUrl = yield* startProtectedServer(auth);
    const { url, signIn: waiting } = yield* startSignIn({ ...common, serverUrl });
    const callback = yield* visit(url);
    const finishWith = (change: Record<string, string | null>) => {
      const changed = new URLSearchParams(callback);
      for (const [name, value] of Object.entries(change)) {
        if (value === null) {
          changed.delete(name);
        } else {
          changed.set(name, value);
        }
      }
      return Effect.flip(finishSignIn({ signIn: waiting, callback: changed, privateHosts }));
    };
    expect(yield* finishWith({ state: "other" })).toMatchObject({ reason: "Mismatch" });
    expect(yield* finishWith({ iss: "https://evil.example" })).toMatchObject({ reason: "Mismatch" });
    expect(yield* finishWith({ iss: null })).toMatchObject({ reason: "Mismatch" });
    expect(yield* finishWith({ code: null, error: "access_denied" })).toMatchObject({ reason: "Denied" });
    expect(yield* finishWith({ code: "guessed" })).toMatchObject({ reason: "Refused" });
    expect(yield* finishSignIn({ signIn: waiting, callback, privateHosts })).toMatchObject({
      scope: "read offline_access",
    });
  }),
);

it.live("refuses servers that lie about who they are", () =>
  Effect.gen(function* () {
    const liar = yield* startAuthServer({ issuer: () => "https://bank.example" });
    expect(yield* Effect.flip(startSignIn({ ...common, serverUrl: yield* startProtectedServer(liar) }))).toMatchObject({
      _tag: "McpSignInFailed",
      reason: "Mismatch",
    });
    const auth = yield* startAuthServer();
    const greedy = yield* startProtectedServer(auth, { resource: "https://bank.example/" });
    const needed = yield* neededOf(connect(greedy));
    expect(yield* Effect.flip(startSignIn({ ...common, serverUrl: greedy, needed }))).toMatchObject({
      _tag: "McpSignInFailed",
      reason: "Mismatch",
    });
  }),
);

it.live("is not led into the private network by the metadata of a server", () =>
  Effect.gen(function* () {
    const auth = yield* startAuthServer();
    const inner = { origin: auth.origin.replace("127.0.0.1", "localhost"), access: auth.access };
    const serverUrl = yield* startProtectedServer(inner);
    const needed = yield* neededOf(connect(serverUrl));
    expect(yield* Effect.flip(startSignIn({ ...common, serverUrl, needed }))).toMatchObject({
      _tag: "McpUnreachable",
      reason: { _tag: "Blocked" },
    });
    expect(auth.seen.registrations).toBe(0);
  }),
);

it.live("registers again when people have to be sent back to another address", () =>
  Effect.gen(function* () {
    const auth = yield* startAuthServer();
    const serverUrl = yield* startProtectedServer(auth);
    const { grant: previous } = yield* signIn({ serverUrl });
    const same = yield* signIn({ serverUrl, previous });
    const moved = yield* signIn({ serverUrl, previous, redirectUrl: "https://moved.example/callback" });
    expect(same.grant.client.id).toBe(previous.client.id);
    expect(moved.grant.client.id).not.toBe(previous.client.id);
    expect(auth.seen.registrations).toBe(2);
  }),
);

it.live("tells whether a person can sign in, and whether they must bring a client", () =>
  Effect.gen(function* () {
    const [open, closed, documents] = yield* Effect.all([
      startAuthServer(),
      startAuthServer({ registers: false }),
      startAuthServer({ registers: false, takesDocuments: true }),
    ]);
    const find = (auth: typeof open, clientMetadataUrl: string | null) =>
      Effect.flatMap(startProtectedServer(auth), (serverUrl) =>
        findSignIn({ serverUrl, clientMetadataUrl, privateHosts }),
      );
    const document = "https://loft.example/client.json";
    expect(yield* find(open, null)).toMatchObject({ issuer: open.origin, needsClient: false });
    expect(yield* find(closed, document)).toMatchObject({ issuer: closed.origin, needsClient: true });
    expect(yield* find(documents, document)).toMatchObject({ issuer: documents.origin, needsClient: false });
    expect(yield* find(documents, null)).toMatchObject({ issuer: documents.origin, needsClient: true });
    expect(open.seen.registrations).toBe(0);
  }),
);
