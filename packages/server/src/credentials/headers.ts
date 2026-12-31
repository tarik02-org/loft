import { CredentialRef } from "@loft/domain/Credential";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Base64 from "effect/encoding/Base64";

import type { CredentialValue } from "./value.ts";

/** A key that stays on the server is no header. */
export class NoHeaders extends Schema.TaggedError<NoHeaders>()("NoHeaders", { ref: CredentialRef }) {
  override get message(): string {
    return `${this.ref} is a key, which can't be used to sign in over HTTP`;
  }
}

const authorization = (scheme: string, secret: string) => ({ authorization: Redacted.make(`${scheme} ${secret}`) });

/** What signs a request in: a bearer token, or a name with a password. */
export const headersOf = (
  ref: CredentialRef,
  value: CredentialValue,
): Effect.Effect<Readonly<Record<string, Redacted.Redacted>>, NoHeaders> => {
  switch (value._tag) {
    case "Secret":
      return Effect.succeed(authorization("Bearer", Redacted.value(value.value)));
    case "OAuth":
      return Effect.succeed(authorization("Bearer", Redacted.value(value.accessToken)));
    case "Login":
      return Effect.succeed(
        authorization("Basic", Base64.encode(`${value.username}:${Redacted.value(value.password)}`)),
      );
    case "Ssh":
    case "Age":
    case "Gpg":
      return Effect.fail(new NoHeaders({ ref }));
  }
};
