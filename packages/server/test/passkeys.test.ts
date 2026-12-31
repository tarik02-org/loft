// @module-tag database
import * as Domain from "@loft/domain/Auth";
import { waitUntil } from "@loft/domain/testing/waiting";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import { expect, it } from "@effect/vitest";

import { makeAuthenticator } from "./support/fakes/authenticator.ts";
import type { Authenticator } from "./support/fakes/authenticator.ts";
import { cookieOf, makeMachine, PASSWORD } from "./support/loft/apiServer.ts";
import { forFile } from "./support/forFile.ts";

const ORIGIN = "https://loft.example.com";
const machine = await forFile(makeMachine);
const server = await forFile(machine.start({ LOFT_ORIGIN: ORIGIN }));

const PAGE = { host: "loft.example.com", origin: ORIGIN };
const decodeChallenge = Schema.decodeUnknownSync(Schema.fromJsonString(Domain.Challenge));
const decodePasskeys = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Array(Domain.Passkey)));

const challenge = Effect.fnUntraced(function* () {
  const { challenge: given, host } = decodeChallenge(
    (yield* server.request("POST /api/auth/challenge", { headers: PAGE })).text,
  );
  expect(host).toBe("loft.example.com");
  return given;
});
type Answer = Effect.Success<ReturnType<Authenticator["get"]>>;
const signIn = (body: Answer) => server.request("POST /api/auth/sign-in/passkey", { headers: PAGE, body });

it.live("signs in with a passkey once per challenge, until it is removed", () =>
  Effect.gen(function* () {
    const authenticator = yield* makeAuthenticator({ counts: false });
    const done = yield* server.request("POST /api/auth/setup", {
      headers: PAGE,
      body: { secret: server.setupSecret(), password: PASSWORD },
    });
    const owner = { ...PAGE, cookie: cookieOf(done) };
    const add = Effect.fnUntraced(function* (credential: Effect.Success<ReturnType<Authenticator["create"]>>) {
      return (yield* server.request("POST /api/auth/passkeys", { headers: owner, body: { name: "Key", credential } }))
        .status;
    });

    // One that was not added yet, and one made on a page of another site.
    expect(
      (yield* signIn(yield* Effect.flatMap(challenge(), (given) => authenticator.get(given, ORIGIN)))).status,
    ).toBe(403);
    expect(
      yield* add(yield* Effect.flatMap(challenge(), (given) => authenticator.create(given, "https://evil.example"))),
    ).toBe(403);
    // Challenges that the server did not make.
    const made = yield* challenge();
    const altered = `${made.slice(0, 20)}${made[20] === "A" ? "B" : "A"}${made.slice(21)}`;
    expect(yield* add(yield* authenticator.create(altered, ORIGIN))).toBe(403);
    expect(yield* add(yield* Effect.flatMap(challenge(), (given) => authenticator.create(given, ORIGIN)))).toBe(204);

    const answer = yield* Effect.flatMap(challenge(), (given) => authenticator.get(given, ORIGIN));
    expect((yield* signIn(yield* authenticator.get(altered, ORIGIN))).status).toBe(403);
    const signedIn = yield* signIn(answer);
    expect(signedIn.status).toBe(204);
    const cookie = { ...PAGE, cookie: cookieOf(signedIn) };
    expect(yield* server.statusOf("threads.list", cookie)).toBe(200);
    // The same answer again, as somebody who saw it would send it.
    expect((yield* signIn(answer)).status).toBe(403);
    expect(
      (yield* signIn(yield* Effect.flatMap(challenge(), (given) => authenticator.get(given, "https://evil.example"))))
        .status,
    ).toBe(403);
    const other = yield* makeAuthenticator({ counts: false });
    const forged = yield* Effect.flatMap(challenge(), (given) => other.get(given, ORIGIN));
    expect((yield* signIn({ ...forged, id: answer.id, rawId: answer.rawId })).status).toBe(403);
    expect(
      (yield* signIn(yield* Effect.flatMap(challenge(), (given) => authenticator.get(given, ORIGIN)))).status,
    ).toBe(204);

    const passkeys = Effect.fnUntraced(function* () {
      return decodePasskeys((yield* server.request("GET /api/auth/passkeys", { headers: owner })).text);
    });
    const [passkey] = yield* passkeys();
    expect(passkey).toMatchObject({ name: "Key", host: "loft.example.com" });
    const removed = yield* server.request(`DELETE /api/auth/passkeys/${passkey?.id ?? ""}`, { headers: owner });
    expect(removed.status).toBe(204);
    expect(yield* passkeys()).toEqual([]);
    expect(
      (yield* signIn(yield* Effect.flatMap(challenge(), (given) => authenticator.get(given, ORIGIN)))).status,
    ).toBe(403);
  }),
);

it.live("does not take a counter that went back, which a copied authenticator has", () =>
  Effect.gen(function* () {
    const authenticator = yield* makeAuthenticator({ counts: true });
    const secret = yield* machine.resetLink();
    const done = yield* server.request("POST /api/auth/setup", { headers: PAGE, body: { secret, password: PASSWORD } });
    const owner = { ...PAGE, cookie: cookieOf(done) };
    const credential = yield* Effect.flatMap(challenge(), (given) => authenticator.create(given, ORIGIN));
    yield* server.request("POST /api/auth/passkeys", { headers: owner, body: { name: "Key", credential } });
    const [earlier, later] = [
      yield* Effect.flatMap(challenge(), (given) => authenticator.get(given, ORIGIN)),
      yield* Effect.flatMap(challenge(), (given) => authenticator.get(given, ORIGIN)),
    ];
    expect((yield* signIn(later)).status).toBe(204);
    expect((yield* signIn(earlier)).status).toBe(403);
  }),
);

it.live("does not take it either while a sign-in with a later one goes on", () =>
  Effect.gen(function* () {
    const authenticator = yield* makeAuthenticator({ counts: true });
    const secret = yield* machine.resetLink();
    const done = yield* server.request("POST /api/auth/setup", { headers: PAGE, body: { secret, password: PASSWORD } });
    const owner = { ...PAGE, cookie: cookieOf(done) };
    const credential = yield* Effect.flatMap(challenge(), (given) => authenticator.create(given, ORIGIN));
    yield* server.request("POST /api/auth/passkeys", { headers: owner, body: { name: "Key", credential } });
    const [earlier, later] = [
      yield* Effect.flatMap(challenge(), (given) => authenticator.get(given, ORIGIN)),
      yield* Effect.flatMap(challenge(), (given) => authenticator.get(given, ORIGIN)),
    ];
    const statuses = yield* machine.sql((sql) =>
      Effect.gen(function* () {
        const [isHeld, mayEnd] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()];
        const holding = yield* sql`SELECT 1 FROM passkeys FOR UPDATE`.pipe(
          Effect.andThen(Deferred.succeed(isHeld, undefined)),
          Effect.andThen(Deferred.await(mayEnd)),
          sql.withTransaction,
          Effect.forkChild,
        );
        yield* Deferred.await(isHeld);
        /** Both have read the counter by then, and found theirs to be a later one. */
        const begin = Effect.fnUntraced(function* (answer: Answer, count: number) {
          const signingIn = yield* Effect.forkChild(signIn(answer));
          yield* sql`
          SELECT 1 FROM pg_stat_activity
          WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE '%passkeys%'
        `.pipe(waitUntil(`${count} sign-ins to wait`, (waiting) => waiting.length === count));
          return signingIn;
        });
        const both = [yield* begin(later, 1), yield* begin(earlier, 2)];
        yield* Deferred.succeed(mayEnd, undefined);
        yield* Fiber.join(holding);
        return (yield* Effect.forEach(both, Fiber.join)).map(({ status }) => status);
      }),
    );
    expect(statuses).toEqual([204, 403]);
  }),
);
