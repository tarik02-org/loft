import type { CredentialRef } from "@loft/domain/Credential";
import { Rejected } from "@loft/domain/error";
import type { NewValue } from "@loft/domain/Keychain";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";

import { generateAge, importAge } from "./ageKeys.ts";
import { importGpg } from "./gpgKeys.ts";
import { makePassword, makeToken } from "./newPassword.ts";
import { generateKey, importKey } from "./sshKeys.ts";
import type { CredentialValue } from "./value.ts";

/** What a person entered, as it is kept. */
export const valueOf = (ref: CredentialRef, value: NewValue): Effect.Effect<CredentialValue, Rejected> => {
  switch (value._tag) {
    case "Secret":
      return Effect.succeed({ _tag: "Secret", value: Redacted.make(value.value) });
    case "NewSecret":
      return Effect.map(makeToken(), (token) => ({ _tag: "Secret", value: token }) as const);
    case "Login":
      return Effect.succeed({ ...value, password: Redacted.make(value.password) });
    case "NewLogin":
      return Effect.map(
        makePassword({}),
        (password) => ({ _tag: "Login", username: value.username, password }) as const,
      );
    case "OAuth":
      return Effect.succeed({
        ...value,
        accessToken: Redacted.make(value.accessToken),
        refreshToken: value.refreshToken === null ? null : Redacted.make(value.refreshToken),
        renewal: { _tag: "Nobody" },
      });
    case "NewSsh":
      return Effect.succeed(generateKey(ref));
    case "Ssh": {
      const key = importKey(value.privateKey, ref);
      return key instanceof Error
        ? Effect.fail(new Rejected({ reason: { _tag: "Invalid" }, detail: `This key can't be used: ${key.message}` }))
        : Effect.succeed(key);
    }
    case "Gpg":
      return importGpg(value.privateKey, value.passphrase);
    case "NewAge":
      return generateAge;
    case "Age":
      return importAge(value.identity);
  }
};
