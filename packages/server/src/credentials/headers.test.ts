import { credentialRefOf } from "@loft/domain/Credential";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";

import { headersOf } from "./headers.ts";
import type { CredentialValue } from "./value.ts";

const REF = credentialRefOf("pier");
const signsIn = (value: CredentialValue) =>
  Effect.map(headersOf(REF, value), ({ authorization }) => authorization && Redacted.value(authorization));

it.effect("signs a request in with a token or a password, and with no key", () =>
  Effect.gen(function* () {
    expect(yield* signsIn({ _tag: "Secret", value: Redacted.make("t0ken") })).toBe("Bearer t0ken");
    expect(
      yield* signsIn({
        _tag: "OAuth",
        accessToken: Redacted.make("access"),
        refreshToken: Redacted.make("refresh"),
        expiresAt: null,
        renewal: { _tag: "Nobody" },
      }),
    ).toBe("Bearer access");
    // The example of RFC 7617, whose password is not of ASCII alone.
    expect(yield* signsIn({ _tag: "Login", username: "test", password: Redacted.make("123£") })).toBe(
      "Basic dGVzdDoxMjPCow==",
    );
    const key = { _tag: "Ssh", privateKey: Redacted.make("private"), publicKey: "public" } as const;
    expect(yield* Effect.flip(signsIn(key))).toMatchObject({ _tag: "NoHeaders" });
  }),
);
