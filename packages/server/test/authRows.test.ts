// @module-tag database
import * as Effect from "effect/Effect";
import * as Domain from "@loft/domain/Auth";
import * as Schema from "effect/Schema";
import { expect, it } from "@effect/vitest";

import { makeAuthenticator } from "./support/fakes/authenticator.ts";
import { cookieOf, makeMachine, PASSWORD, signIn } from "./support/loft/apiServer.ts";
import { forFile } from "./support/forFile.ts";

const ORIGIN = "https://loft.example.com";
const PAGE = { host: "loft.example.com", origin: ORIGIN };
const machine = await forFile(makeMachine);
let server = await forFile(machine.start({ LOFT_ORIGIN: ORIGIN }));

const decodeStatus = Schema.decodeUnknownSync(Schema.fromJsonString(Domain.AuthStatus));
const decodeChallenge = Schema.decodeUnknownSync(Schema.fromJsonString(Domain.Challenge));
const decodeToken = Schema.decodeUnknownSync(Schema.fromJsonString(Domain.CreatedToken));

const setUp = (secret: string | undefined) =>
  server.request("POST /api/auth/setup", { headers: PAGE, body: { secret, password: PASSWORD } });
const challenge = Effect.fnUntraced(function* () {
  return decodeChallenge((yield* server.request("POST /api/auth/challenge", { headers: PAGE })).text).challenge;
});
const asks = (headers: Record<string, string>) => server.statusOf("threads.list", { ...PAGE, ...headers });

it.live("takes a password that cannot be read for one that is set, which only a new link replaces", () =>
  Effect.gen(function* () {
    expect((yield* setUp(server.setupSecret())).status).toBe(204);
    yield* server.stop;
    yield* machine.sql((sql) => sql`UPDATE owner_password SET hash = 'not a hash'`);
    server = yield* machine.start({ LOFT_ORIGIN: ORIGIN });

    expect(server.setupLink()).toBeUndefined();
    const status = decodeStatus((yield* server.request("GET /api/auth", { headers: PAGE })).text);
    expect(status.state).toBe("signedOut");
    const refused = yield* signIn(server, PASSWORD, PAGE);
    expect(refused.status).not.toBe(204);
    expect(refused.cookie).toBe("");

    expect((yield* setUp(yield* machine.resetLink())).status).toBe(204);
    expect((yield* signIn(server, PASSWORD, PAGE)).status).toBe(204);
  }),
);

it.live("lets nobody in by a session or a token with an end that is no time", () =>
  Effect.gen(function* () {
    const cookie = cookieOf(yield* signIn(server, PASSWORD, PAGE));
    const made = yield* server.request("POST /api/auth/tokens", {
      headers: { ...PAGE, cookie },
      body: { name: "Script", limits: null, days: 1 },
    });
    const authorization = `Bearer ${decodeToken(made.text).secret}`;
    expect([yield* asks({ cookie }), yield* asks({ authorization })]).toEqual([200, 200]);

    yield* machine.sql((sql) => sql`UPDATE api_tokens SET expires_at = 'infinity'`);
    expect(yield* asks({ authorization })).not.toBe(200);
    yield* machine.sql((sql) => sql`UPDATE sessions SET expires_at = 'infinity'`);
    expect(yield* asks({ cookie })).not.toBe(200);
    yield* machine.sql((sql) => sql`DELETE FROM sessions`);
  }),
);

it.live("lets nobody in by a passkey with a count that cannot be one", () =>
  Effect.gen(function* () {
    const authenticator = yield* makeAuthenticator({ counts: true });
    const cookie = cookieOf(yield* signIn(server, PASSWORD, PAGE));
    const credential = yield* Effect.flatMap(challenge(), (given) => authenticator.create(given, ORIGIN));
    const added = yield* server.request("POST /api/auth/passkeys", {
      headers: { ...PAGE, cookie },
      body: { name: "Key", credential },
    });
    expect(added.status).toBe(204);
    const use = Effect.fnUntraced(function* () {
      return yield* server.request("POST /api/auth/sign-in/passkey", {
        headers: PAGE,
        body: yield* Effect.flatMap(challenge(), (given) => authenticator.get(given, ORIGIN)),
      });
    });
    expect((yield* use()).status).toBe(204);

    yield* machine.sql((sql) => sql`UPDATE passkeys SET counter = -1`);
    const refused = yield* use();
    expect(refused.status).not.toBe(204);
    expect(refused.cookie).toBe("");
  }),
);
