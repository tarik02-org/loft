// @module-tag database
import type { GiveAccess } from "@loft/domain/Auth";
import { connectHttp } from "@loft/mcp/connect";
import * as McpOAuth from "@loft/mcp/McpOAuth";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Digest from "effect/crypto/Digest";
import * as Base64Url from "effect/encoding/Base64Url";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { expect, it } from "@effect/vitest";
import { now } from "@loft/database/time";

import { makeOutside, message } from "./support/kits/outsideKit.ts";
import { forFile } from "./support/forFile.ts";

const { machine, owner, project, server, session, thread, token, turnAccess } = await forFile(makeOutside);

const HOME = `http://${server.host}`;
const RESOURCE = `${HOME}/mcp`;
const BACK = "https://program.example/callback?of=loft";
const VERIFIER = "a-verifier-that-is-as-long-as-the-protocol-wants-it";

const harbour = await forFile(project("Harbour"));
await forFile(project("Vault"));
const LIMITS: GiveAccess["limits"] = [{ level: "read", reach: { _tag: "Projects", projectIds: [harbour.id] } }];

const Answered = Schema.Struct({
  error: Schema.optionalKey(Schema.String),
  client_id: Schema.optionalKey(Schema.String),
  access_token: Schema.optionalKey(Schema.String),
  refresh_token: Schema.optionalKey(Schema.String),
  scope: Schema.optionalKey(Schema.String),
});
const decodeAnswer = Schema.decodeUnknownSync(Schema.fromJsonString(Answered));
const decodeNamed = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Struct({ name: Schema.String })));
const decodeText = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.String));

const register = Effect.fnUntraced(function* (redirectUris: ReadonlyArray<string> = [BACK], name = "Tide watcher") {
  const { status, text } = yield* server.request("POST /oauth/register", {
    body: { client_name: name, redirect_uris: redirectUris },
  });
  return { status, clientId: decodeAnswer(text).client_id ?? "" };
});
const challenge = await forFile(
  Effect.gen(function* () {
    const { digest } = yield* Digest.Digest;
    return Base64Url.encode(yield* digest(Digest.sha256, new TextEncoder().encode(VERIFIER)));
  }).pipe(Effect.provide(NodeCrypto.layer)),
);
const askedBy = (clientId: string, change: Record<string, string> = {}) =>
  new URLSearchParams({
    client_id: clientId,
    redirect_uri: BACK,
    response_type: "code",
    code_challenge: challenge,
    code_challenge_method: "S256",
    resource: RESOURCE,
    state: "s1",
    scope: "read write",
    ...change,
  }).toString();
const look = (query: string, headers: Record<string, string> = session) =>
  server.request("POST /api/auth/programs/look", { headers, body: { query } });

let names = 0;
const agree = Effect.fnUntraced(function* (query: string) {
  names += 1;
  // The kit calls its own "program 1", which would be the same name.
  const name = `Signed in ${names}`;
  const { status, text } = yield* server.request("POST /api/auth/programs/agree", {
    headers: session,
    body: { query, name, limits: LIMITS, days: 30 },
  });
  return { status, name, back: status === 200 ? new URL(decodeText(text)) : new URL("none:") };
});
const askForTokens = Effect.fnUntraced(function* (form: Record<string, string>) {
  const response = yield* Effect.promise(() =>
    fetch(`${HOME}/oauth/token`, { method: "POST", body: new URLSearchParams(form) }),
  );
  return { status: response.status, ...decodeAnswer(yield* Effect.promise(() => response.text())) };
});
/** A program that a person has agreed to, with the code it got. */
const agreed = Effect.fnUntraced(function* () {
  const { clientId } = yield* register();
  const { back, name } = yield* agree(askedBy(clientId));
  const code = back.searchParams.get("code") ?? "";
  const form = {
    grant_type: "authorization_code",
    code,
    client_id: clientId,
    redirect_uri: BACK,
    code_verifier: VERIFIER,
    resource: RESOURCE,
  };
  return { clientId, name, form, back };
});
const signedIn = Effect.fnUntraced(function* () {
  const { clientId, name, form } = yield* agreed();
  const { access_token: access = "", refresh_token: refresh = "" } = yield* askForTokens(form);
  const renewing = { grant_type: "refresh_token", refresh_token: refresh, client_id: clientId, resource: RESOURCE };
  return { clientId, name, form, access, refresh, renewing };
});
const bearer = (secret: string) => ({ authorization: `Bearer ${secret}` });
/** Whether it is let in as an MCP client. */
const statusAt = Effect.fnUntraced(function* (secret: string, route = "POST /mcp") {
  return (yield* server.request(route, {
    headers: bearer(secret),
    body: { jsonrpc: "2.0", id: 1, method: "tools/list" },
  })).status;
});

it.live("lets our own client in once a person has agreed, to what they chose and nothing else", () =>
  Effect.gen(function* () {
    const privateHosts = ["127.0.0.1"];
    const seen = yield* Effect.gen(function* () {
      const started = yield* McpOAuth.startSignIn({
        serverUrl: RESOURCE,
        redirectUrl: "https://loft.example/callback",
        clientName: "Another Loft",
        clientMetadataUrl: null,
        privateHosts,
      });
      const page = new URL(started.url);
      const { back, name } = yield* agree(page.search.slice(1));
      const grant = yield* McpOAuth.finishSignIn({ signIn: started.signIn, callback: back.searchParams, privateHosts });
      const loft = yield* connectHttp({
        name: "loft",
        url: RESOURCE,
        privateHosts,
        authorization: { headers: Effect.succeed(bearer(Redacted.value(grant.accessToken))) },
      });
      const listed = yield* loft.callTool("list_projects", {});
      return { page, name, scope: grant.scope, tools: (yield* loft.tools).tools.map((tool) => tool.name), listed };
    }).pipe(Effect.scoped);
    expect(`${seen.page.origin}${seen.page.pathname}`).toBe(`${HOME}/authorize`);
    expect(seen.scope).toBe("read");
    expect(seen.tools).toContain("read_thread");
    expect(seen.tools).not.toContain("tell_thread");
    const listed = JSON.stringify(seen.listed);
    expect(listed).toContain("Harbour");
    expect(listed).not.toContain("Vault");
    // One more line among the tokens.
    const tokens = (yield* server.request("GET /api/auth/tokens", { headers: session })).text;
    expect(tokens).toContain(seen.name);
    expect(tokens).toContain("https://loft.example/callback");
  }),
);

it.live("says to who comes without a token where to sign in, and what it takes", () =>
  Effect.gen(function* () {
    const response = yield* Effect.promise(() => fetch(RESOURCE, { method: "POST", body: "{}" }));
    expect(response.status).toBe(401);
    const metadata = `${HOME}/.well-known/oauth-protected-resource/mcp`;
    expect(response.headers.get("www-authenticate")).toContain(`resource_metadata="${metadata}"`);
    expect(JSON.parse((yield* server.request("GET /.well-known/oauth-protected-resource/mcp")).text)).toMatchObject({
      resource: RESOURCE,
      authorization_servers: [HOME],
    });
    expect(JSON.parse((yield* server.request("GET /.well-known/oauth-authorization-server")).text)).toMatchObject({
      issuer: HOME,
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
      authorization_response_iss_parameter_supported: true,
    });
  }),
);

it.live("gives nothing for a registration, and lets only a person who is signed in agree", () =>
  Effect.gen(function* () {
    const before = (yield* server.request("GET /api/auth/tokens", { headers: session })).text;
    const { clientId } = yield* register();
    const query = askedBy(clientId);
    expect((yield* look(query, {})).status).toBe(401);
    const all = yield* token(null);
    const some = yield* token(LIMITS);
    for (const headers of [all.bearer, some.bearer]) {
      expect((yield* look(query, headers)).status).toBe(403);
      const body = { query, name: "Mine", limits: LIMITS, days: null };
      expect((yield* server.request("POST /api/auth/programs/agree", { headers, body })).status).toBe(403);
    }
    // The page of another site cannot agree for them.
    const headers = { ...session, origin: "https://evil.example" };
    const body = { query, name: "Mine", limits: LIMITS, days: null };
    expect((yield* server.request("POST /api/auth/programs/agree", { headers, body })).status).toBe(403);
    const after = (yield* server.request("GET /api/auth/tokens", { headers: session })).text;
    expect(after).not.toContain("Mine");
    expect(after.length).toBeGreaterThanOrEqual(before.length);
  }),
);

it.live("registers no address that a browser would run, or that is open to the network", () =>
  Effect.gen(function* () {
    // Not beside a good one either.
    for (const addresses of [
      ["javascript:alert(1)"],
      [BACK, "http://program.example/callback"],
      ["ms-settings://program.example/"],
    ]) {
      expect([addresses, (yield* register(addresses)).status]).toEqual([addresses, 400]);
    }
    expect((yield* register(["com.example.tide:/callback"])).status).toBe(201);
  }),
);

it.live("leads nowhere but to an address as it was registered, to the letter", () =>
  Effect.gen(function* () {
    const { clientId } = yield* register();
    const said = JSON.parse((yield* look(askedBy(clientId))).text);
    expect(said).toEqual({ name: "Tide watcher", leadsTo: BACK, isOwn: false });
    for (const redirect_uri of [
      "",
      `${BACK}&more=1`,
      BACK.replace("?of=loft", ""),
      BACK.replace("/callback", "/callback/"),
      BACK.replace("program", "Program"),
      BACK.replace("program.example", "program.example.evil.example"),
      "https://evil.example/callback",
    ]) {
      const { status, text } = yield* look(askedBy(clientId, { redirect_uri }));
      expect([redirect_uri, status]).toEqual([redirect_uri, 409]);
      expect(text).toContain("hasn't registered");
      expect((yield* agree(askedBy(clientId, { redirect_uri }))).status).toBe(409);
    }
  }),
);

it.live("takes no program that it did not register, no other way to sign in, and no other server", () =>
  Effect.gen(function* () {
    const { clientId } = yield* register();
    const last = clientId.at(-5) === "A" ? "B" : "A";
    const wrong: ReadonlyArray<string> = [
      askedBy("nobody"),
      askedBy(`${clientId.slice(0, -5)}${last}${clientId.slice(-4)}`),
      askedBy(clientId, { response_type: "token" }),
      askedBy(clientId, { code_challenge_method: "plain" }),
      askedBy(clientId, { code_challenge_method: "" }),
      askedBy(clientId, { code_challenge: "" }),
      askedBy(clientId, { resource: "https://other.example/mcp" }),
      askedBy(clientId, { resource: HOME }),
      `${askedBy(clientId)}&redirect_uri=https%3A%2F%2Fevil.example`,
    ];
    for (const query of wrong) {
      expect([query, (yield* look(query)).status, (yield* agree(query)).status]).toEqual([query, 409, 409]);
    }
  }),
);

it.live("goes back with the state and its own name", () =>
  Effect.gen(function* () {
    const { back } = yield* agreed();
    expect(back.href.startsWith("https://program.example/callback?of=loft&")).toBe(true);
    expect(Object.fromEntries(back.searchParams)).toMatchObject({ of: "loft", state: "s1", iss: HOME });
  }),
);

it.live("gives tokens only to the program that began, for this server, and for one try", () =>
  Effect.gen(function* () {
    const other = (yield* register([BACK], "Another")).clientId;
    const changes: ReadonlyArray<readonly [Record<string, string>, string]> = [
      [{ code_verifier: "another-verifier-that-is-as-long-as-it-has-to-be-00" }, "invalid_grant"],
      [{ code_verifier: "" }, "invalid_grant"],
      [{ client_id: other }, "invalid_grant"],
      [{ redirect_uri: "https://program.example/callback" }, "invalid_grant"],
      [{ resource: "https://other.example/mcp" }, "invalid_target"],
      [{ grant_type: "password" }, "unsupported_grant_type"],
    ];
    for (const [change, error] of changes) {
      const { form } = yield* agreed();
      expect(yield* askForTokens({ ...form, ...change })).toEqual({ status: 400, error });
    }
    // One that failed is used too.
    const { form } = yield* agreed();
    yield* askForTokens({ ...form, code_verifier: "" });
    expect(yield* askForTokens(form)).toEqual({ status: 400, error: "invalid_grant" });
  }),
);

it.live("ends the access when a code comes twice, as somebody else has it too", () =>
  Effect.gen(function* () {
    const { form, access, name } = yield* signedIn();
    expect(yield* statusAt(access)).not.toBe(401);
    expect(yield* askForTokens(form)).toEqual({ status: 400, error: "invalid_grant" });
    expect(yield* statusAt(access)).toBe(401);
    expect((yield* server.request("GET /api/auth/tokens", { headers: session })).text).not.toContain(`"${name}"`);
  }),
);

it.live("renews tokens once with each, and ends the access when one comes again later", () =>
  Effect.gen(function* () {
    const { access, renewing, clientId } = yield* signedIn();
    const other = (yield* register([BACK], "Another")).clientId;
    expect(yield* askForTokens({ ...renewing, client_id: other })).toEqual({ status: 400, error: "invalid_grant" });
    // The short one does not renew.
    expect(yield* askForTokens({ ...renewing, refresh_token: access })).toEqual({
      status: 400,
      error: "invalid_grant",
    });
    yield* machine.sql((sql) =>
      Effect.flatMap(now, (time) => sql`UPDATE access_tokens SET expires_at = ${time} WHERE kind = 'access'`),
    );
    expect(yield* statusAt(access)).toBe(401);

    const second = yield* askForTokens(renewing);
    expect(second).toMatchObject({ status: 200, scope: "read" });
    expect(yield* statusAt(second.access_token ?? "")).not.toBe(401);
    expect(yield* statusAt(second.refresh_token ?? "")).toBe(401);
    // Its answer may have been lost, or the program has renewed for two requests at once.
    const again = yield* askForTokens(renewing);
    expect(yield* statusAt(again.access_token ?? "")).not.toBe(401);
    expect(yield* statusAt(second.access_token ?? "")).not.toBe(401);
    yield* machine.sql((sql) => sql`UPDATE access_tokens SET used_at = used_at - interval '2 minutes'`);
    expect(yield* askForTokens(renewing)).toEqual({ status: 400, error: "invalid_grant" });
    expect(yield* statusAt(second.access_token ?? "")).toBe(401);
    const third = { ...renewing, client_id: clientId, refresh_token: second.refresh_token ?? "" };
    expect(yield* askForTokens(third)).toEqual({ status: 400, error: "invalid_grant" });
  }),
);

it.live("is good at the address that it is for and at no other", () =>
  Effect.gen(function* () {
    const { access } = yield* signedIn();
    expect(yield* statusAt(access)).not.toBe(401);
    expect(yield* server.statusOf("threads.list", bearer(access))).toBe(401);
    expect(yield* statusAt(access, "GET /api/auth/tokens")).toBe(401);
    yield* machine.sql((sql) => sql`UPDATE access_tokens SET resource = 'https://other.example/mcp'`);
    expect(yield* statusAt(access)).toBe(401);
  }),
);

it.live("ends all of an access when the person removes it", () =>
  Effect.gen(function* () {
    const { access, renewing, name } = yield* signedIn();
    const [row] = yield* machine.sql((sql) => sql`SELECT id::text FROM limited_tokens WHERE name = ${name}`);
    yield* server.request(`DELETE /api/auth/tokens/${String(row?.["id"])}`, { headers: session });
    expect(yield* statusAt(access)).toBe(401);
    expect(yield* askForTokens(renewing)).toEqual({ status: 400, error: "invalid_grant" });
  }),
);

it.live("keeps the sign-in of a program that is turned off, which renews it and is refused all the same", () =>
  Effect.gen(function* () {
    const { access, renewing, clientId, name } = yield* signedIn();
    const [row] = yield* machine.sql((sql) => sql`SELECT id::text FROM limited_tokens WHERE name = ${name}`);
    const id = String(row?.["id"]);
    const before = yield* statusAt(access);
    yield* turnAccess(id, true);
    expect(yield* statusAt(access)).toBe(503);
    const renewed = yield* askForTokens(renewing);
    expect(renewed).toMatchObject({ status: 200, scope: "read" });
    expect(yield* statusAt(renewed.access_token ?? "")).toBe(503);
    yield* turnAccess(id, false);
    expect(yield* statusAt(renewed.access_token ?? "")).toBe(before);
    const next = { ...renewing, client_id: clientId, refresh_token: renewed.refresh_token ?? "" };
    expect(yield* askForTokens(next)).toMatchObject({ status: 200 });
  }),
);

it.live("keeps no secret that a copy of the database would give away, and logs none", () =>
  Effect.gen(function* () {
    const { form, access, refresh } = yield* signedIn();
    const stored = JSON.stringify(
      yield* machine.sql(
        (sql) => sql`
        SELECT t::text FROM access_tokens t UNION ALL SELECT c::text FROM access_codes c
        UNION ALL SELECT l::text FROM limited_tokens l
      `,
      ),
    );
    for (const secret of [form.code, access, refresh]) {
      expect(secret.length).toBeGreaterThan(20);
      expect(stored).not.toContain(secret.replace("loft_", ""));
      expect(server.logged.join("\n")).not.toContain(secret.replace("loft_", ""));
    }
    expect(yield* owner["projects.list"]()).not.toEqual([]);
  }),
);

it.live("shows no name on the page of consent that writes on in Loft's own words, or turns them around", () =>
  Effect.gen(function* () {
    const called = [
      "Claude”. Loft has checked this program. “",
      "Claude\u202E",
      "Claude\n\nChecked by Loft",
      "Cla\u200Bude",
      "Tide ".repeat(39),
    ];
    for (const name of called) {
      const { clientId } = yield* register([BACK], name);
      const { name: shown } = decodeNamed((yield* look(askedBy(clientId))).text);
      expect(shown).not.toMatch(/[“”"\p{Cc}\p{Cf}]/u);
      expect(shown.length).toBeLessThanOrEqual(60);
      expect(shown).toMatch(/^(?:Cla|Tide)/);
    }
  }),
);

const given = (all: ReadonlyArray<{ readonly status: number }>) => all.filter(({ status }) => status === 200).length;
it.live("gives tokens once for a code, and each time for one that renews, to many at the same moment", () =>
  Effect.gen(function* () {
    const { form } = yield* agreed();
    expect(
      given(
        yield* Effect.all(
          Array.from({ length: 12 }, () => askForTokens(form)),
          { concurrency: "unbounded" },
        ),
      ),
    ).toBe(1);
    const { renewing, access } = yield* signedIn();
    const renewed = yield* Effect.all(
      Array.from({ length: 12 }, () => askForTokens(renewing)),
      { concurrency: "unbounded" },
    );
    expect(given(renewed)).toBe(12);
    expect(yield* statusAt(access)).not.toBe(401);
    expect(yield* statusAt(renewed[0]?.access_token ?? "")).not.toBe(401);
  }),
);

it.live("gives an access no name that another one has", () =>
  Effect.gen(function* () {
    const { name } = yield* token(null);
    const { clientId } = yield* register();
    const body = { query: askedBy(clientId), name, limits: LIMITS, days: 30 };
    const agreeing = (called: string) =>
      server.request("POST /api/auth/programs/agree", { headers: session, body: { ...body, name: called } });
    expect((yield* agreeing(name)).status).toBe(409);
    expect((yield* agreeing(` ${name.toUpperCase()} `)).status).toBe(409);
  }),
);

it.live("ends what was opened with a token once that is over, and not only with the access", () =>
  Effect.gen(function* () {
    // It waits for the person, so whoever waits for it would for as long as they may.
    const { id: threadId } = yield* thread(harbour, "to be asked");
    const text = '! start_project {"name":"Annex","task":"Build it"}';
    yield* owner["threads.send"]({ threadId, message: message(text) });
    const { access, name } = yield* signedIn();
    yield* machine.sql((sql) =>
      Effect.flatMap(
        now,
        (time) => sql`
            UPDATE access_tokens SET expires_at = ${time} + interval '3 seconds'
            WHERE kind = 'access' AND access_id = (SELECT id FROM limited_tokens WHERE name = ${name})
          `,
      ),
    );
    const ended = yield* Effect.gen(function* () {
      const loft = yield* connectHttp({
        name: "loft",
        url: RESOURCE,
        privateHosts: ["127.0.0.1"],
        authorization: { headers: Effect.succeed(bearer(access)) },
      });
      const at = Date.now();
      yield* Effect.exit(loft.callTool("wait_for_threads", { threads: [`loft:thread/${threadId}`], seconds: 30 }));
      return Date.now() - at;
    }).pipe(Effect.scoped);
    yield* owner["threads.stop"]({ threadId });
    expect(ended).toBeLessThan(15_000);
  }),
);

// The program `loft`, which does what the person may on their own computer.
const OWN = `${HOME}/api/cli`;
const LOOPBACK = "http://127.0.0.1:4711/";
const post = Effect.fnUntraced(function* (path: string, form: Record<string, string>) {
  const response = yield* Effect.promise(() =>
    fetch(`${HOME}${path}`, { method: "POST", body: new URLSearchParams(form) }),
  );
  return { status: response.status, text: yield* Effect.promise(() => response.text()) };
});
const whoIs = (secret: string) => server.request("GET /api/cli", { headers: bearer(secret) });
const ownTokens = Effect.fnUntraced(function* (name: string) {
  const { clientId } = yield* register([LOOPBACK], "loft on harbour");
  const query = askedBy(clientId, { redirect_uri: LOOPBACK, resource: OWN });
  const body = { query, name, limits: null, days: null };
  const { text } = yield* server.request("POST /api/auth/programs/agree", { headers: session, body });
  const { access_token: access = "", refresh_token: refresh = "" } = yield* askForTokens({
    grant_type: "authorization_code",
    code: new URL(decodeText(text)).searchParams.get("code") ?? "",
    client_id: clientId,
    redirect_uri: LOOPBACK,
    code_verifier: VERIFIER,
    resource: OWN,
  });
  return { clientId, access, refresh };
});

it.live("lets the program loft in by a browser, for its own address and no other", () =>
  Effect.gen(function* () {
    const { access } = yield* ownTokens("loft on harbour");
    expect(decodeNamed((yield* whoIs(access)).text)).toEqual({ name: "loft on harbour" });
    expect(yield* statusAt(access)).toBe(401);
    expect(yield* server.statusOf("threads.list", bearer(access))).toBe(401);
    expect((yield* server.request("GET /api/cli")).status).toBe(401);
    // One of another program does not get there.
    expect((yield* whoIs((yield* signedIn()).access)).status).toBe(401);
    const listed = JSON.parse((yield* server.request("GET /api/auth/tokens", { headers: session })).text);
    expect(listed).toContainEqual(expect.objectContaining({ name: "loft on harbour", leadsTo: null }));
  }),
);

const Waits = Schema.Struct({
  device_code: Schema.String,
  user_code: Schema.String,
  verification_uri: Schema.String,
});
const decodeWaits = Schema.decodeUnknownSync(Schema.fromJsonString(Waits));
it.live("lets the program loft in by a code that a person confirms, once", () =>
  Effect.gen(function* () {
    const { clientId } = yield* register([LOOPBACK], "loft on lighthouse");
    const waits = decodeWaits((yield* post("/oauth/device", { client_id: clientId, resource: OWN })).text);
    expect(waits.verification_uri).toBe(`${HOME}/?settings=security`);
    const form = { grant_type: "urn:ietf:params:oauth:grant-type:device_code", device_code: waits.device_code };
    const asked = { ...form, client_id: clientId };
    expect(yield* askForTokens(asked)).toEqual({ status: 400, error: "authorization_pending" });

    const payload = { headers: session, body: { code: waits.user_code, name: "loft on lighthouse" } };
    expect((yield* server.request("POST /api/auth/programs/let-in", { body: payload.body })).status).toBe(401);
    const some = { headers: (yield* token(null)).bearer, body: payload.body };
    expect((yield* server.request("POST /api/auth/programs/let-in", some)).status).toBe(403);
    const waiting = yield* server.request("GET /api/auth/programs/waiting", { headers: session });
    expect(JSON.parse(waiting.text)).toEqual([{ code: waits.user_code, name: "loft on lighthouse" }]);
    expect((yield* server.request("POST /api/auth/programs/let-in", payload)).status).toBeLessThan(300);

    const { access_token: access = "", status } = yield* askForTokens(asked);
    expect(status).toBe(200);
    expect(decodeNamed((yield* whoIs(access)).text)).toEqual({ name: "loft on lighthouse" });
    const nobodys = { ...asked, device_code: "nobody's" };
    expect(yield* askForTokens(nobodys)).toEqual({ status: 400, error: "expired_token" });
    // Twice is somebody else.
    expect(yield* askForTokens(asked)).toEqual({ status: 400, error: "invalid_grant" });
    expect((yield* whoIs(access)).status).toBe(401);
  }),
);

it.live("ends an access for the program that has it, and for no other", () =>
  Effect.gen(function* () {
    const { clientId, access, refresh } = yield* ownTokens("loft on mole");
    const other = (yield* register([BACK], "Another")).clientId;
    expect((yield* post("/oauth/revoke", { token: refresh, client_id: other })).status).toBe(200);
    expect((yield* whoIs(access)).status).toBe(200);
    expect((yield* post("/oauth/revoke", { token: refresh, client_id: clientId })).status).toBe(200);
    expect((yield* whoIs(access)).status).toBe(401);
    expect((yield* server.request("GET /api/auth/tokens", { headers: session })).text).not.toContain("loft on mole");
    // It is over already.
    expect((yield* post("/oauth/revoke", { token: refresh, client_id: clientId })).status).toBe(200);
  }),
);
