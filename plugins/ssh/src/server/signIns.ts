import type { CredentialRef } from "@loft/domain/Credential";
import type { CredentialMissing, Keychain } from "@loft/plugin/server/Keychain";
import * as Effect from "effect/Effect";
import type * as Redacted from "effect/Redacted";

import type { SigningIn } from "./config.ts";

/** How Loft signs in at a host, with the password where it has one. */
export interface SignIn {
  readonly how: SigningIn;
  readonly password: Redacted.Redacted | undefined;
}

export const signInWith = (keychain: Keychain["Service"]) =>
  Effect.fnUntraced(function* (credential: CredentialRef | null): Effect.fn.Return<SignIn, CredentialMissing> {
    if (credential === null) {
      return { how: { _tag: "Password" }, password: undefined };
    }
    const { kind } = yield* keychain.about(credential);
    return kind === "ssh"
      ? { how: { _tag: "Key", ...(yield* keychain.agent(credential)) }, password: undefined }
      : { how: { _tag: "Password" }, password: (yield* keychain.read(credential)).token };
  });
