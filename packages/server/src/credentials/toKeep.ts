import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import type { CredentialToKeep } from "@loft/plugin/server/PasswordPlaces";
import type { Site } from "@loft/domain/Site";
import * as Effect from "effect/Effect";
import type * as Redacted from "effect/Redacted";

import { fingerprintOf } from "./fingerprint.ts";
import type { CredentialValue } from "./value.ts";

/** The hash of a public key as `authorized_keys` has it. */
export const fingerprintIn = (publicKey: string) =>
  Effect.provide(
    fingerprintOf(Uint8Array.from(Buffer.from(publicKey.split(" ")[1] ?? "", "base64"))),
    NodeCrypto.layerDigest,
  );

interface Said extends Pick<CredentialToKeep, "ref" | "title"> {
  readonly sites?: ReadonlyArray<Site> | undefined;
  readonly code?: Redacted.Redacted | undefined;
}

/** A value as places of plugins take it; nothing for a kind that only Loft itself keeps. */
export const toKeep = Effect.fnUntraced(function* ({ ref, title, sites = [], code }: Said, value: CredentialValue) {
  switch (value._tag) {
    case "Secret":
      return { kind: "secret", ref, title, value: value.value } satisfies CredentialToKeep;
    case "Login": {
      const { username, password } = value;
      return { kind: "login", ref, title, username, password, sites, code } satisfies CredentialToKeep;
    }
    case "Ssh": {
      const { privateKey, publicKey } = value;
      const fingerprint = yield* fingerprintIn(publicKey);
      return { kind: "ssh", ref, title, privateKey, publicKey, fingerprint } satisfies CredentialToKeep;
    }
    case "OAuth":
    case "Age":
    case "Gpg":
      return undefined;
  }
});
