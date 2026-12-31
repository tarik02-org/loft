// @module-tag database
import * as Domain from "@loft/domain/Auth";
import { CredentialRef, OWN_STORE } from "@loft/domain/Credential";
import { CredentialName } from "@loft/domain/Keychain";
import type { LoginSaid, NewValue } from "@loft/domain/Keychain";
import { WebSite } from "@loft/domain/Site";
import { NO_ZONE } from "@loft/domain/Zones";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { expect, it } from "@effect/vitest";

import { makeAuthenticator } from "./support/fakes/authenticator.ts";
import { cookieOf, makeMachine, PASSWORD } from "./support/loft/apiServer.ts";
import { forFile } from "./support/forFile.ts";

const ORIGIN = "https://loft.example.com";
const PAGE = { host: "loft.example.com", origin: ORIGIN };
const machine = await forFile(makeMachine);
const server = await forFile(machine.start({ LOFT_ORIGIN: ORIGIN }));

const setup = await forFile(
  server.request("POST /api/auth/setup", {
    headers: PAGE,
    body: { secret: server.setupSecret(), password: PASSWORD },
  }),
);
const person = { ...PAGE, cookie: cookieOf(setup) };
const loft = await forFile(server.loft(person));
const create = (name: string, value: NewValue, login?: LoginSaid) =>
  loft["credentials.create"]({
    store: OWN_STORE,
    name: CredentialName.make(name),
    description: "",
    zones: NO_ZONE,
    value,
    ...(login === undefined ? {} : { login }),
  });

const decodeChallenge = Schema.decodeUnknownSync(Schema.fromJsonString(Domain.Challenge));
const decodeToken = Schema.decodeUnknownSync(Schema.fromJsonString(Domain.CreatedToken));
const TAKE_OUT = "POST /api/auth/credential-value";
const copy = Effect.fnUntraced(function* (ref: string, proof: unknown, headers: Record<string, string> = person) {
  const body = { ref, what: "value", proof };
  const { status, text, cached } = yield* server.request(TAKE_OUT, { headers, body });
  return { status, text, cached };
});
const byPassword = (password: string): Domain.Proof => ({ _tag: "Password", password });

it.live("gives a value out only to who shows once more that they are the person, and writes it down", () =>
  Effect.gen(function* () {
    const [login, secret, key, signedIn] = [
      yield* create("shop", { _tag: "Login", username: "mira", password: "typed-in-password" }),
      yield* create("token", { _tag: "Secret", value: "typed-in-token" }),
      yield* create("key", { _tag: "NewSsh" }),
      yield* create("account", {
        _tag: "OAuth",
        accessToken: "typed-in-access",
        refreshToken: "typed-in-refresh",
        expiresAt: null,
      }),
    ];
    const [password, token] = [yield* copy(login, byPassword(PASSWORD)), yield* copy(secret, byPassword(PASSWORD))];
    expect([password.status, JSON.parse(password.text)]).toEqual([200, { value: "typed-in-password" }]);
    expect([token.status, JSON.parse(token.text)]).toEqual([200, { value: "typed-in-token" }]);
    expect([password.cached, token.cached]).toEqual(["no-store", "no-store"]);

    const issued = yield* server.request("POST /api/auth/tokens", {
      headers: person,
      body: { name: "Program", limits: null, days: 1 },
    });
    const program = { ...PAGE, authorization: `Bearer ${decodeToken(issued.text).secret}` };
    const refused = [
      yield* copy(login, byPassword("not the password")),
      // A session alone, a program with an API token, one that has a cookie beside it, and who only knows the password.
      yield* copy(login, undefined),
      yield* copy(login, byPassword(PASSWORD), program),
      yield* copy(login, byPassword(PASSWORD), { ...program, cookie: person.cookie }),
      yield* copy(login, byPassword(PASSWORD), PAGE),
      // Another page in the same browser.
      yield* copy(login, byPassword(PASSWORD), { ...person, origin: "https://harbour.example" }),
      // A pass is good for a card alone, and only one that the server has made.
      yield* copy(login, { _tag: "Pass", pass: "AAAA" }),
      yield* copy(key, byPassword(PASSWORD)),
      yield* copy(signedIn, byPassword(PASSWORD)),
      yield* copy("loft/none", byPassword(PASSWORD)),
    ];
    expect(refused.map(({ status }) => status)).toEqual([403, 400, 403, 403, 401, 403, 403, 409, 409, 404]);
    expect(refused.filter(({ text }) => /typed-in|PRIVATE/.test(text))).toEqual([]);

    const { secrets } = yield* loft["secrets.list"]();
    const usesOf = (ref: string) => secrets.find((one) => one.ref === ref)?.uses?.map(({ by, count }) => [by, count]);
    expect([usesOf(login), usesOf(secret), usesOf(key)]).toEqual([[["copied", 1]], [["copied", 1]], []]);
    expect(server.logged.filter((line) => line.includes("typed-in"))).toEqual([]);
  }),
);

it.live("keeps the password from before a change for a month, and gives it out in the same way", () =>
  Effect.gen(function* () {
    const login = yield* create("changed", { _tag: "Login", username: "mira", password: "the-first-one" });
    const change = (value: NewValue) =>
      loft["credentials.update"]({ ref: login, description: "", zones: NO_ZONE, value });
    const previous = Effect.fnUntraced(function* () {
      const body = { ref: login, what: "previous", proof: byPassword(PASSWORD) };
      const { status, text } = yield* server.request(TAKE_OUT, { headers: person, body });
      return status === 200 ? JSON.parse(text).value : undefined;
    });
    const none = yield* previous();
    yield* change({ _tag: "Login", username: "mira", password: "the-second-one" });
    // Another name alone is no other password.
    yield* change({ _tag: "Login", username: "mira-lind", password: "the-second-one" });
    const kept = yield* previous();
    yield* machine.sql((sql) => sql`UPDATE logins SET previous_at = previous_at - interval '31 days'`);
    expect([none, kept, yield* previous()]).toEqual([undefined, "the-first-one", undefined]);
  }),
);

it.live("takes a passkey in the place of the password, once for each answer", () =>
  Effect.gen(function* () {
    const login = yield* create("bank", { _tag: "Login", username: "mira", password: "behind-a-passkey" });
    const authenticator = yield* makeAuthenticator({ counts: false });
    const challenge = Effect.fnUntraced(function* () {
      return decodeChallenge((yield* server.request("POST /api/auth/challenge", { headers: PAGE })).text).challenge;
    });
    const added = yield* server.request("POST /api/auth/passkeys", {
      headers: person,
      body: {
        name: "Key",
        credential: yield* Effect.flatMap(challenge(), (given) => authenticator.create(given, ORIGIN)),
      },
    });
    expect(added.status).toBe(204);

    const proof = {
      _tag: "Passkey",
      answer: yield* Effect.flatMap(challenge(), (given) => authenticator.get(given, ORIGIN)),
    };
    const first = yield* copy(login, proof);
    expect(first.status).toBe(200);
    expect(JSON.parse(first.text)).toEqual({ value: "behind-a-passkey" });
    expect((yield* copy(login, proof)).status).toBe(403);
  }),
);

it.live("shows codes that change to people and not to programs, and keeps what they are made of to itself", () =>
  Effect.gen(function* () {
    const seed = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
    const login = yield* create(
      "with-codes",
      { _tag: "Login", username: "mira", password: "p" },
      { sites: [{ _tag: "Web", address: WebSite.make("shop.example.com") }], code: seed },
    );
    const plain = yield* create("without-codes", { _tag: "Login", username: "mira", password: "p" });
    const now = yield* loft["secrets.codeNow"]({ ref: login });
    const none = yield* loft["secrets.codeNow"]({ ref: plain });
    expect(now?.code).toMatch(/^\d{6}$/);
    expect(now?.lasts).toBeLessThanOrEqual(30_000);
    expect(none).toBeNull();

    const issued = yield* server.request("POST /api/auth/tokens", {
      headers: person,
      body: { name: "Another", limits: null, days: 1 },
    });
    const program = yield* server.loft({ ...PAGE, authorization: `Bearer ${decodeToken(issued.text).secret}` });
    const refused = yield* Effect.flip(program["secrets.codeNow"]({ ref: CredentialRef.make("loft/with-codes") }));
    expect(refused).toMatchObject({ _tag: "SessionNeeded" });

    const listed = (yield* server.request("POST /api/rpc", { headers: person, body: { tag: "secrets.list" } })).text;
    expect(listed).toContain("shop.example.com");
    expect(listed).not.toContain(seed);
  }),
);
