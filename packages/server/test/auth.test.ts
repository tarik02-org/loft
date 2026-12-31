// @module-tag database
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Domain from "@loft/domain/Auth";
import * as Duration from "effect/Duration";
import * as Schema from "effect/Schema";
import { expect, it } from "@effect/vitest";

import { connect, cookieOf, makeMachine, PASSWORD, signIn } from "./support/loft/apiServer.ts";
import { forFile } from "./support/forFile.ts";

const machine = await forFile(makeMachine);
let server = await forFile(machine.start());
const firstSecret = server.setupSecret() ?? "";

const ID = "00000000-0000-4000-8000-000000000000";
const withIds = (route: string) => route.replaceAll(/:\w+/g, ID);
const NOBODY: Record<string, string> = {};
const session = Effect.fnUntraced(function* () {
  return { cookie: cookieOf(yield* signIn(server)) };
});
/** Whether something of the app is answered, by the HTTP status. */
const asks = (headers: Record<string, string>) => server.statusOf("threads.list", headers);
const status = Effect.fnUntraced(function* (route: string, headers: Record<string, string>) {
  return (yield* server.request(route, { headers })).status;
});

/** What a page needs before anybody has signed in, and nothing else. */
const OPEN = [
  "GET /api/auth",
  "POST /api/auth/challenge",
  "POST /api/auth/sign-in/here",
  "POST /api/auth/setup",
  "POST /api/auth/sign-in",
  "POST /api/auth/sign-in/passkey",
];
/** The same for an app that is no page. */
const OPEN_TO_APPS = "POST /api/auth/sign-in/app";
/** For servers elsewhere, and browsers they send back: `mcpApi.test.ts` and `connections.test.ts` have what these check themselves. */
const OPEN_ANYWHERE = [
  "GET /api/mcp/callback",
  "GET /api/mcp/client",
  "GET /api/connections/callback",
  // What each lets nobody do without a person: `programSignIns.test.ts`.
  "GET /.well-known/oauth-protected-resource",
  "GET /.well-known/oauth-protected-resource/mcp",
  "GET /.well-known/oauth-authorization-server",
  "POST /oauth/register",
  "POST /oauth/token",
  "POST /oauth/device",
  "POST /oauth/revoke",
];

/** The same for everybody: `health.test.ts`. The app's files are there only with `LOFT_WEB_DIR`: `webApp.test.ts`. */
const OPEN_TO_ALL = ["GET /api/health", "GET /sw.js", "GET /assets/:part", "GET /link/files/:name"];

/** People's own computers call it and sign with their keys. What one gets that nobody has allowed: `computers.test.ts`. */
const COMPUTERS = "GET /api/link";
/** Programs of plugins call it, and show the plugin who they are. With nobody to hear one, it says so: `linkScript.test.ts`. */
const PROGRAMS = "GET /api/program/:program";
/** Say where this Loft is, and nothing else that is not the same for everybody: `linkScript.test.ts`. */
const SCRIPTS = [
  "GET /link/:word",
  "GET /link/windows/:word",
  "GET /link/:program/:word",
  "GET /link/windows/:program/:word",
];

/** What asks itself who sends: see `eventHooks.test.ts`, `automationHooks.test.ts` and `pluginHooks.test.ts`. */
const SIGNED = ["POST /api/hooks/events/:key", "POST /api/hooks/:name/:key"];

const decodeSessions = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Array(Domain.Session)));
const decodeToken = Schema.decodeUnknownSync(Schema.fromJsonString(Domain.CreatedToken));
const decodeApp = Schema.decodeUnknownSync(Schema.fromJsonString(Domain.AppSession));
const decodeStatus = Schema.decodeUnknownSync(Schema.fromJsonString(Domain.AuthStatus));

const authStatus = Effect.fnUntraced(function* () {
  return decodeStatus((yield* server.request("GET /api/auth")).text);
});
const setUp = (secret: string, password: string) =>
  server.request("POST /api/auth/setup", { body: { secret, password } });

it.live("is set up with the link it logs, and with nothing else", () =>
  Effect.gen(function* () {
    expect(yield* authStatus()).toEqual({ state: "new", passkeys: false });
    expect((yield* setUp("guess", PASSWORD)).status).toBe(403);
    // Too short, which must not use up the link.
    expect((yield* setUp(firstSecret, "short")).status).toBe(400);
    const done = yield* setUp(firstSecret, PASSWORD);
    expect(done.status).toBe(204);
    expect(yield* asks({ cookie: cookieOf(done) })).toBe(200);
    expect(yield* authStatus()).toEqual({ state: "signedOut", passkeys: false });
  }),
);

it.live("closes every route there is to who has no credentials, or wrong ones", () =>
  Effect.gen(function* () {
    // The lists of what there is come from the router itself.
    expect(server.routes).toContain("POST /api/rpc");
    const open = [...OPEN, OPEN_TO_APPS, ...OPEN_ANYWHERE, ...OPEN_TO_ALL, ...SIGNED, COMPUTERS, PROGRAMS, ...SCRIPTS];
    const closed = server.routes.filter((route) => !open.includes(route));
    expect(closed).toHaveLength(server.routes.length - open.length);
    const cookieName = (yield* session()).cookie.split("=")[0];
    for (const headers of [
      NOBODY,
      { cookie: `${cookieName}=wrong` },
      { authorization: "Bearer loft_wrong" },
      { authorization: "LoftApp wrong" },
    ]) {
      for (const route of closed) {
        expect(`${route} ${yield* status(withIds(route), headers)}`).toBe(`${route} 401`);
      }
    }
  }),
);

it.live("closes every route to WebSockets but that for computers, and opens one with a session", () =>
  Effect.gen(function* () {
    const closed = server.routes.filter((route) => route.startsWith("GET ") && route !== COMPUTERS);
    for (const route of closed) {
      const url = `ws://${server.host}${withIds(route.slice(4))}`;
      expect([route, yield* connect(url, {})]).toEqual([route, undefined]);
    }
    const socket = yield* connect(`ws://${server.host}/api/rpc`, yield* session());
    expect(socket).toBeDefined();
    socket?.close();
  }),
);

it.live("sets the password once with a link, also after a restart", () =>
  Effect.gen(function* () {
    expect((yield* setUp(firstSecret, "another password")).status).toBe(403);
    yield* server.stop;
    server = yield* machine.start();
    expect(server.setupSecret()).toBeUndefined();
    expect((yield* setUp(firstSecret, "another password")).status).toBe(403);
    expect((yield* signIn(server)).status).toBe(204);
  }),
);

it.live("lets an owner who forgot the password back in, and ends the sessions there were", () =>
  Effect.gen(function* () {
    const before = yield* session();
    const replaced = yield* machine.resetLink();
    const expired = yield* machine.resetLink(Duration.zero);
    expect((yield* setUp(expired, "a new password")).status).toBe(403);
    const secret = yield* machine.resetLink();
    expect((yield* setUp(replaced, "a new password")).status).toBe(403);
    // Until the link is used, all stays as it was.
    expect(yield* asks(before)).toBe(200);
    expect((yield* setUp(secret, "a new password")).status).toBe(204);
    expect(yield* asks(before)).toBe(401);
    expect((yield* signIn(server)).status).toBe(403);
    const headers = { cookie: cookieOf(yield* signIn(server, "a new password")) };

    // A password that is set another way ends a link too.
    const unused = yield* machine.resetLink();
    const changed = yield* server.request("PUT /api/auth/password", {
      headers,
      body: { current: "a new password", next: PASSWORD },
    });
    expect(changed.status).toBe(204);
    expect((yield* setUp(unused, "a third password")).status).toBe(403);
  }),
);

const list = Effect.fnUntraced(function* (headers: Record<string, string>) {
  return decodeSessions((yield* server.request("GET /api/auth/sessions", { headers })).text);
});

it.live("ends a session by its age, by hand, and when it signs out", () =>
  Effect.gen(function* () {
    const [old, kept, ended] = [yield* session(), yield* session(), yield* session()];
    const oldId = (yield* list(old)).find(({ current }) => current)?.id ?? "";
    yield* machine.sql(
      (sql) => sql`
    UPDATE sessions SET created_at = created_at - interval '31 days', expires_at = expires_at - interval '31 days'
    WHERE id = ${oldId}
  `,
    );
    expect(yield* asks(old)).toBe(401);

    const endedId = (yield* list(ended)).find(({ current }) => current)?.id ?? "";
    expect(yield* status(`DELETE /api/auth/sessions/${endedId}`, kept)).toBe(204);
    expect(yield* asks(ended)).toBe(401);

    const other = yield* session();
    expect(yield* status("DELETE /api/auth/sessions", kept)).toBe(204);
    expect(yield* asks(other)).toBe(401);
    expect(yield* list(kept)).toHaveLength(1);

    const out = yield* server.request("POST /api/auth/sign-out", { headers: kept });
    expect(out.cookie).toContain("Max-Age=0");
    expect(yield* asks(kept)).toBe(401);
  }),
);

it.live("ends the other sessions with a new password, and keeps this one", () =>
  Effect.gen(function* () {
    const [own, other] = [yield* session(), yield* session()];
    const change = (current: string) =>
      server.request("PUT /api/auth/password", { headers: own, body: { current, next: PASSWORD } });
    expect((yield* change("not the password")).status).toBe(403);
    expect(yield* asks(other)).toBe(200);
    expect((yield* change(PASSWORD)).status).toBe(204);
    expect(yield* asks(other)).toBe(401);
    expect(yield* asks(own)).toBe(200);
  }),
);

it.live(
  "closes the sockets of a session that ended",
  () =>
    Effect.gen(function* () {
      const headers = yield* session();
      const socket = yield* connect(`ws://${server.host}/api/rpc`, headers);
      const closed = yield* Effect.forkChild(
        Effect.callback<boolean>((resume) => {
          socket?.addEventListener("close", () => {
            resume(Effect.succeed(true));
          });
        }),
        { startImmediately: true },
      );
      yield* server.request("POST /api/auth/sign-out", { headers });
      expect(yield* Fiber.join(closed)).toBe(true);
    }),
  5000,
);

it.live("turns developer mode on for whoever says the password once more, and never for an API token", () =>
  Effect.gen(function* () {
    const headers = yield* session();
    const isOn = Effect.map(server.request("POST /api/rpc", { headers, body: { tag: "updates.state" } }), ({ text }) =>
      text.includes('"isDeveloperMode":true'),
    );
    const turnOn = (own: Readonly<Record<string, string>>, password: string) =>
      Effect.map(
        server.request("PUT /api/auth/developer-mode", {
          headers: own,
          body: { proof: { _tag: "Password", password } },
        }),
        ({ status: answered }) => answered,
      );
    const turnOff = (own: Readonly<Record<string, string>>) =>
      Effect.map(
        server.request("DELETE /api/auth/developer-mode", { headers: own }),
        ({ status: answered }) => answered,
      );
    const made = yield* server.request("POST /api/auth/tokens", {
      headers,
      body: { name: "script", limits: null, days: null },
    });
    const token = { authorization: `Bearer ${JSON.parse(made.text).secret}` };

    expect(yield* turnOff(headers)).toBe(204);
    expect(yield* isOn).toBe(false);
    expect([yield* turnOn(token, PASSWORD), yield* turnOn(headers, "not the password")]).toEqual([403, 403]);
    expect(yield* isOn).toBe(false);
    expect(yield* turnOn(headers, PASSWORD)).toBe(204);
    expect(yield* isOn).toBe(true);
    expect(yield* turnOff(token)).toBe(403);
    expect(yield* isOn).toBe(true);
  }),
);

it.live("takes API tokens until they end or are revoked, for everything but signing in", () =>
  Effect.gen(function* () {
    const headers = yield* session();
    const create = Effect.fnUntraced(function* (name: string, days: number | null) {
      const response = yield* server.request("POST /api/auth/tokens", { headers, body: { name, limits: null, days } });
      const { token, secret } = decodeToken(response.text);
      return { id: token.id, bearer: { authorization: `Bearer ${secret}` }, secret };
    });
    const [lasting, short] = [yield* create("lasting", null), yield* create("short", 7)];
    expect(yield* asks(lasting.bearer)).toBe(200);
    expect(yield* asks(short.bearer)).toBe(200);
    // One that leaked cannot make another, or see who is signed in.
    expect(yield* status("POST /api/auth/tokens", lasting.bearer)).toBe(403);
    expect(yield* status("GET /api/auth/sessions", lasting.bearer)).toBe(403);

    const shown = (yield* server.request("GET /api/auth/tokens", { headers })).text;
    const stored = yield* machine.sql((sql) => sql`SELECT api_tokens::text FROM api_tokens`);
    for (const text of [shown, JSON.stringify(stored)]) {
      expect(text).toContain("lasting");
      expect(text).not.toContain(lasting.secret.replace("loft_", ""));
    }

    yield* machine.sql((sql) => sql`UPDATE api_tokens SET expires_at = expires_at - interval '8 days'`);
    expect(yield* asks(short.bearer)).toBe(401);
    expect(yield* asks(lasting.bearer)).toBe(200);
    // A token that is over is not made good by the session beside it.
    expect(yield* asks({ ...headers, ...short.bearer })).toBe(401);
    // The proxy's own sign-in is not one here, and is not in the way of one.
    expect(yield* asks({ authorization: "Basic bG9mdDpsb2Z0" })).toBe(401);
    expect(yield* asks({ ...headers, authorization: "Basic bG9mdDpsb2Z0" })).toBe(200);
    expect(yield* status(`DELETE /api/auth/tokens/${lasting.id}`, headers)).toBe(204);
    expect(yield* asks(lasting.bearer)).toBe(401);
  }),
);

const signInApp = (headers: Record<string, string> = NOBODY, password = PASSWORD) =>
  server.request(OPEN_TO_APPS, { headers, body: { password, device: "Kim's phone" } });
const app = Effect.fnUntraced(function* () {
  const { secret } = decodeApp((yield* signInApp()).text);
  return { headers: { authorization: `LoftApp ${secret}` }, secret };
});

it.live("lets an app in by a header, with a session as that of a browser", () =>
  Effect.gen(function* () {
    const { status: signedIn, cookie } = yield* signInApp();
    expect([signedIn, cookie]).toEqual([200, ""]);
    expect((yield* signInApp(NOBODY, "not the password")).status).toBe(403);
    const [browser, { headers }] = [yield* session(), yield* app()];
    expect(yield* asks(headers)).toBe(200);
    const socket = yield* connect(`ws://${server.host}/api/rpc`, headers);
    expect(socket).toBeDefined();
    socket?.close();

    const own = (yield* list(headers)).find(({ current }) => current);
    expect(own).toMatchObject({ device: "Kim's phone" });
    expect((yield* list(browser)).find(({ current }) => current)).toMatchObject({ device: null });
    expect(yield* status(`DELETE /api/auth/sessions/${own?.id ?? ""}`, browser)).toBe(204);
    expect(yield* asks(headers)).toBe(401);

    const other = yield* app();
    expect(yield* status("POST /api/auth/sign-out", other.headers)).toBe(204);
    expect(yield* asks(other.headers)).toBe(401);
  }),
);

it.live("gives no page the session of an app, and takes none from one", () =>
  Effect.gen(function* () {
    const own = `http://${server.host}`;
    for (const origin of [own, "https://evil.example", "null"]) {
      expect([origin, (yield* signInApp({ origin })).status]).toEqual([origin, 403]);
    }
    const [browser, { headers, secret }] = [yield* session(), yield* app()];
    expect(yield* asks({ ...headers, origin: own })).toBe(403);
    expect(yield* asks({ ...headers, ...browser, origin: own })).toBe(403);
    // Phones say so of their WebSockets, to which a page can give no header.
    const socket = yield* connect(`ws://${server.host}/api/rpc`, { ...headers, origin: own });
    expect(socket).toBeDefined();
    socket?.close();

    // What one has is nothing in the place of the other, and what is over is not made good by a cookie beside it.
    const [name = "", secretOfBrowser = ""] = browser.cookie.split("=");
    expect(yield* asks({ cookie: `${name}=${secret}` })).toBe(401);
    expect(yield* asks({ authorization: `LoftApp ${secretOfBrowser}` })).toBe(401);
    expect(yield* asks({ authorization: `Bearer ${secret}` })).toBe(401);
    expect(yield* asks({ ...browser, authorization: "LoftApp wrong" })).toBe(401);
    // No page of another site is told that it may ask with a header of its own.
    const asked = yield* server.request("OPTIONS /api/rpc", { headers: { origin: "https://evil.example" } });
    expect([200, 204]).not.toContain(asked.status);
  }),
);

it.live("keeps neither the password nor a session's secret in the database", () =>
  Effect.gen(function* () {
    const { cookie } = yield* session();
    const stored = JSON.stringify(
      yield* machine.sql((sql) => sql`SELECT hash FROM owner_password UNION ALL SELECT hash FROM sessions`),
    );
    expect(stored).toMatch(/\$argon2id\$v=19\$m=\d+,t=\d+,p=\d+\$/);
    expect(stored).not.toContain(PASSWORD);
    expect(stored).not.toContain(cookie.split("=")[1]);
  }),
);

it.live("refuses other sites' pages, also those that point their name here", () =>
  Effect.gen(function* () {
    const headers = yield* session();
    const own = `http://${server.host}`;
    const { port } = new URL(own);
    expect(yield* asks({ ...headers, origin: own })).toBe(200);
    // As through Vite, which passes on the address the browser asked for.
    expect(yield* asks({ ...headers, host: "localhost:4401", origin: "http://localhost:4401" })).toBe(200);
    // The last is another program's page on this machine.
    for (const origin of [
      "https://evil.example",
      "null",
      "http://localhost.evil.example",
      `http://127.0.0.1:${port}1`,
    ]) {
      expect([origin, yield* asks({ ...headers, origin })]).toEqual([origin, 403]);
      expect([origin, yield* status(`POST /api/uploads`, { ...headers, origin })]).toEqual([origin, 403]);
      expect([origin, (yield* signIn(server, PASSWORD, { origin })).status]).toEqual([origin, 403]);
    }
    expect(yield* asks({ ...headers, host: `evil.example:${port}` })).toBe(403);
    expect((yield* signIn(server, PASSWORD, { host: `evil.example:${port}` })).status).toBe(403);

    const url = `ws://${server.host}/api/rpc`;
    expect(yield* connect(url, { ...headers, origin: "https://evil.example" })).toBeUndefined();
    const socket = yield* connect(url, { ...headers, origin: own });
    expect(socket).toBeDefined();
    socket?.close();
  }),
);
