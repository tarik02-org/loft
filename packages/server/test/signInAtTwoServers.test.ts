// @module-tag database
import * as NodeServices from "@effect/platform-node/NodeServices";
import { databaseNow } from "@loft/database/time";
import * as Domain from "@loft/domain/Auth";
import { waitUntil } from "@loft/domain/testing/waiting";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { expect, it } from "@effect/vitest";

import { makeAuthenticator } from "./support/fakes/authenticator.ts";
import { cookieOf, makeMachine, PASSWORD, signIn } from "./support/loft/apiServer.ts";
import type { Server } from "./support/loft/apiServer.ts";
import { forFile } from "./support/forFile.ts";

// A proxy sends each request to either server, and no two of them have to come to the same one.

const ORIGIN = "https://loft.example.com";
/** Nothing listens there: these servers meet in the database alone. */
const CLUSTERED = { LOFT_ORIGIN: ORIGIN, LOFT_CLUSTER_PORT: "5400" };
const PAGE = { host: "loft.example.com", origin: ORIGIN };
const OWN = `${ORIGIN}/api/cli`;
const LOOPBACK = "http://127.0.0.1:4711/";

const machine = await forFile(makeMachine);
const first = await forFile(machine.start(CLUSTERED));
const setUp = await forFile(
  first.request("POST /api/auth/setup", {
    headers: PAGE,
    body: { secret: first.setupSecret(), password: PASSWORD },
  }),
);
const second = await forFile(machine.start(CLUSTERED, { isElsewhere: true }));
const owner = { ...PAGE, cookie: cookieOf(setUp) };

const countOf = (wanted: number, all: ReadonlyArray<{ readonly status: number }>) =>
  all.filter(({ status }) => status === wanted).length;

const decodeChallenge = Schema.decodeUnknownSync(Schema.fromJsonString(Domain.Challenge));
const challengeOf = (server: Server) =>
  Effect.map(
    server.request("POST /api/auth/challenge", { headers: PAGE }),
    ({ text }) => decodeChallenge(text).challenge,
  );

it.live("sets the first password by one of the links that both servers have printed", () =>
  Effect.gen(function* () {
    const place = yield* makeMachine;
    const one = yield* place.start(CLUSTERED);
    const other = yield* place.start(CLUSTERED, { isElsewhere: true });
    const both = yield* Effect.forEach(
      [one, other],
      (server) =>
        server.request("POST /api/auth/setup", {
          headers: PAGE,
          body: { secret: server.setupSecret(), password: PASSWORD },
        }),
      { concurrency: "unbounded" },
    );
    expect([countOf(204, both), countOf(403, both)]).toEqual([1, 1]);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live("takes a passkey's answer to a challenge of the other server, and once at both together", () =>
  Effect.gen(function* () {
    const authenticator = yield* makeAuthenticator({ counts: false });
    const credential = yield* Effect.flatMap(challengeOf(first), (given) => authenticator.create(given, ORIGIN));
    const added = yield* second.request("POST /api/auth/passkeys", {
      headers: owner,
      body: { name: "Key", credential },
    });
    expect(added.status).toBe(204);

    const answer = yield* Effect.flatMap(challengeOf(second), (given) => authenticator.get(given, ORIGIN));
    const give = (server: Server) => server.request("POST /api/auth/sign-in/passkey", { headers: PAGE, body: answer });
    const all = yield* Effect.all([give(first), give(second), give(first), give(second)], {
      concurrency: "unbounded",
    });
    expect(countOf(204, all)).toBe(1);
    expect(countOf(403, all)).toBe(3);
  }),
);

const Answered = Schema.Struct({
  error: Schema.optionalKey(Schema.String),
  client_id: Schema.optionalKey(Schema.String),
  device_code: Schema.optionalKey(Schema.String),
  user_code: Schema.optionalKey(Schema.String),
  access_token: Schema.optionalKey(Schema.String),
});
const decodeAnswer = Schema.decodeUnknownSync(Schema.fromJsonString(Answered));
const decodeWaiting = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Array(Domain.WaitingProgram)));

const post = (server: Server, path: string, body: unknown) =>
  Effect.map(server.request(`POST ${path}`, { headers: PAGE, body }), ({ text }) => decodeAnswer(text));
const registered = Effect.map(
  post(first, "/oauth/register", { client_name: "loft on mole", redirect_uris: [LOOPBACK] }),
  ({ client_id = "" }) => client_id,
);
/** A program that asked one server to be let in, and how it asks what has come of that. */
const waitingAt = Effect.fnUntraced(function* (server: Server) {
  const clientId = yield* registered;
  const { device_code = "", user_code: code = "" } = yield* post(
    server,
    "/oauth/device",
    new URLSearchParams({ client_id: clientId, resource: OWN }),
  );
  const form = new URLSearchParams({
    grant_type: "urn:ietf:params:oauth:grant-type:device_code",
    device_code,
    client_id: clientId,
  });
  return { code, ask: (at: Server) => post(at, "/oauth/token", form) };
});
const waitingSeenAt = (server: Server) =>
  Effect.map(server.request("GET /api/auth/programs/waiting", { headers: owner }), ({ text }) => decodeWaiting(text));

it.live("lets a program in at the server that it did not ask, once", () =>
  Effect.gen(function* () {
    const { code, ask } = yield* waitingAt(first);
    expect(yield* ask(second)).toEqual({ error: "authorization_pending" });
    expect(yield* waitingSeenAt(second)).toEqual([{ code, name: "loft on mole" }]);

    const letIn = (server: Server, name: string) =>
      server.request("POST /api/auth/programs/let-in", { headers: owner, body: { code, name } });
    const both = yield* Effect.all([letIn(first, "one"), letIn(second, "two")], { concurrency: "unbounded" });
    expect([countOf(204, both), countOf(409, both)]).toEqual([1, 1]);
    expect(yield* waitingSeenAt(first)).toEqual([]);

    expect(yield* ask(second)).toMatchObject({ access_token: expect.any(String) });
    expect(yield* ask(first)).toEqual({ error: "invalid_grant" });
  }),
);

it.live("says to a program that a person has refused it at the other server", () =>
  Effect.gen(function* () {
    const { code, ask } = yield* waitingAt(first);
    yield* second.request("POST /api/auth/programs/refuse", { headers: owner, body: { code } });
    expect(yield* waitingSeenAt(first)).toEqual([]);
    expect(yield* ask(first)).toEqual({ error: "access_denied" });
    expect(yield* ask(second)).toEqual({ error: "expired_token" });
  }),
);

it.live("has as many programs wait at both servers as at one", () =>
  Effect.gen(function* () {
    yield* machine.sql(
      (sql) => sql`
        INSERT INTO waiting_programs (code, name, secret, client, resource, until, heard_at)
        SELECT 'code ' || n, 'loft', 'secret ' || n, '', '', ${databaseNow} + interval '1 minute', ${databaseNow}
        FROM generate_series(1, 19) n
      `,
    );
    const both = yield* Effect.all([waitingAt(first), waitingAt(second)], { concurrency: "unbounded" });
    expect(both.filter(({ code }) => code !== "")).toHaveLength(1);
    expect(yield* waitingSeenAt(second)).toHaveLength(20);

    // Those that say nothing any more make room.
    yield* machine.sql((sql) => sql`UPDATE waiting_programs SET heard_at = heard_at - interval '1 minute'`);
    expect(yield* waitingSeenAt(first)).toEqual([]);
    expect((yield* waitingAt(second)).code).not.toBe("");
    yield* machine
      .sql((sql) => sql`SELECT 1 FROM waiting_programs`)
      .pipe(waitUntil("the silent ones to be forgotten", (left) => left.length === 1));
  }),
);

const guess = (server: Server) => Effect.map(signIn(server, "a guess", PAGE), ({ status }) => status);

it.live("gives no more guesses at the password where there are more servers", () =>
  Effect.gen(function* () {
    const all = yield* Effect.forEach([first, second, first, second, first, second, first], guess);
    expect(all).toEqual([403, 403, 403, 403, 403, 429, 429]);
  }),
);
