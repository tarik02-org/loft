// @module-tag database
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import { expect, it } from "@effect/vitest";

import { clockWith } from "@loft/domain/testing/clockWith";
import { cookieOf, makeMachine, PASSWORD, signIn } from "./support/loft/apiServer.ts";
import { forFile } from "./support/forFile.ts";

const ORIGIN = "https://loft.example.com";
const machine = await forFile(makeMachine);
const clock = await forFile(Clock.Clock);
const now = clock.currentTimeMillisUnsafe();
// It stands still, or attempts would come back meanwhile: each takes a while, as passwords are slow to check.
const server = await forFile(machine.start({ LOFT_ORIGIN: ORIGIN }, { clock: clockWith(clock, { now: () => now }) }));

/** As the proxy passes on what a browser at this address sends. */
const from = (address: string) => ({ host: "loft.example.com", origin: ORIGIN, "x-forwarded-for": address });
const attempt = Effect.fnUntraced(function* (password: string, headers: Record<string, string>) {
  return (yield* signIn(server, password, headers)).status;
});

it.live("sets a cookie that only this origin gets, and only over HTTPS", () =>
  Effect.gen(function* () {
    const response = yield* server.request("POST /api/auth/setup", {
      headers: from("192.0.2.1"),
      body: { secret: server.setupSecret(), password: PASSWORD },
    });
    const { cookie } = response;
    expect(cookie).toMatch(/^__Host-loft=/);
    for (const attribute of ["HttpOnly", "Secure", "SameSite=Strict", "Path=/"]) {
      expect(cookie).toContain(attribute);
    }
    expect(cookie).not.toContain("Domain");
    const headers = { cookie: cookieOf(response) };
    const status = (site: Record<string, string>) => server.statusOf("threads.list", { ...headers, ...site });
    expect(yield* status(from("192.0.2.1"))).toBe(200);
    expect(yield* status({ host: "loft.example.com", origin: "http://loft.example.com" })).toBe(403);
    expect(yield* status({ host: "loft.example.com", origin: "https://other.example.com" })).toBe(403);
    expect(yield* status({ host: "other.example.com" })).toBe(403);
    expect(yield* status({ host: "localhost" })).toBe(403);
  }),
);

it.live("limits a stranger's attempts, and not the owner's", () =>
  Effect.gen(function* () {
    const stranger = from("198.51.100.7");
    for (let count = 0; count < 5; count += 1) {
      expect(yield* attempt("a wrong password", stranger)).toBe(403);
    }
    // From now on the right one does not help either.
    expect(yield* attempt(PASSWORD, stranger)).toBe(429);
    // What a client writes itself does not make it another one.
    expect(yield* attempt(PASSWORD, from("203.0.113.5, 198.51.100.7"))).toBe(429);
    expect(yield* attempt(PASSWORD, from("203.0.113.5"))).toBe(204);
  }),
);

it.live("still lets the owner in from where they are signed in, when strangers use up all attempts", () =>
  Effect.gen(function* () {
    const answers = yield* Effect.all(
      Array.from({ length: 60 }, (_, count) => attempt("a wrong password", from(`198.18.0.${count}`))),
      { concurrency: "unbounded" },
    );
    expect(new Set(answers)).toEqual(new Set([403, 429]));
    expect(yield* attempt(PASSWORD, from("203.0.113.99"))).toBe(429);
    expect(yield* attempt(PASSWORD, from("192.0.2.1"))).toBe(204);
  }),
);
