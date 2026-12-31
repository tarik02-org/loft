// @module-tag database
import { CredentialRef, OWN_STORE } from "@loft/domain/Credential";
import { CredentialName } from "@loft/domain/Keychain";
import type { NewValue } from "@loft/domain/Keychain";
import { NO_ZONE } from "@loft/domain/Zones";
import * as Effect from "effect/Effect";
import { expect, it } from "@effect/vitest";

import { cookieOf, makeMachine, PASSWORD } from "./support/loft/apiServer.ts";
import { forFile } from "./support/forFile.ts";

const machine = await forFile(makeMachine);

it.live("takes a value in, and answers with everything but it", () =>
  Effect.gen(function* () {
    const server = yield* machine.start();
    const setup = yield* server.request("POST /api/auth/setup", {
      body: { secret: server.setupSecret(), password: PASSWORD },
    });
    const headers = { cookie: cookieOf(setup) };
    const loft = yield* server.loft(headers);
    const create = (name: string, value: NewValue) =>
      loft["credentials.create"]({
        store: OWN_STORE,
        description: "about it",
        zones: NO_ZONE,
        name: CredentialName.make(name),
        value,
      });
    const values = ["typed-in-secret", "typed-in-password", "typed-in-access", "typed-in-refresh"] as const;
    const [value, password, accessToken, refreshToken] = values;
    const created = [
      yield* create("a-secret", { _tag: "Secret", value }),
      yield* create("a-login", { _tag: "Login", username: "mira", password }),
      yield* create("a-token", { _tag: "OAuth", accessToken, refreshToken, expiresAt: 1 }),
      yield* create("a-key", { _tag: "NewSsh" }),
    ];
    /** The answer as it is sent, or what should not be in it would not be seen. */
    const listed = (yield* server.request("POST /api/rpc", { headers, body: { tag: "credentials.list" } })).text;
    const publicKey = yield* loft["credentials.publicKey"]({ ref: CredentialRef.make("loft/a-key") });
    yield* server.stop;

    expect(created).toEqual(["loft/a-secret", "loft/a-login", "loft/a-token", "loft/a-key"]);
    expect(JSON.parse(listed)).toMatchObject({
      exit: {
        value: {
          // A page of the version before does not open without them.
          stores: ["loft"],
          credentials: [
            { ref: "loft/a-key", kind: "ssh" },
            { ref: "loft/a-login", kind: "login" },
            { ref: "loft/a-secret", kind: "secret" },
            { ref: "loft/a-token", kind: "oauth" },
          ],
        },
      },
    });
    expect(publicKey).toMatch(/^ssh-ed25519 \S+ loft\/a-key$/);
    expect(listed).toContain("about it");
    for (const one of [...values, "PRIVATE KEY", "mira"]) {
      expect(listed).not.toContain(one);
    }
  }),
);
