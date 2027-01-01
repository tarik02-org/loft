import type { CredentialRef } from "@loft/domain/Credential";
import { Rejected } from "@loft/domain/error";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as HttpClientRequest from "effect/http/HttpClientRequest";

import { Credentials } from "./Credentials.ts";
import { CredentialUses } from "./CredentialUses.ts";
import type { Use } from "./CredentialUses.ts";
import { isTellable, secretOf } from "./value.ts";

const unavailable = (detail: string) => new Rejected({ reason: { _tag: "Unavailable" }, detail });

/** Puts the token of a credential to requests, for what the server asks by itself. */
export const makeTokenHeader = Effect.fn("makeTokenHeader")(function* (use: Use) {
  const credentials = yield* Credentials;
  const uses = yield* CredentialUses;
  return Effect.fnUntraced(function* (ref: CredentialRef) {
    const value = yield* Effect.catchTag(
      credentials.current(ref),
      ["NotFound", "NoToken", "StoreUnavailable"],
      ({ message }) => Effect.fail(unavailable(message)),
    );
    if (!isTellable(value)) {
      return yield* unavailable(`${ref} isn't a token`);
    }
    yield* uses.record(ref, use);
    return HttpClientRequest.bearerToken(Redacted.value(secretOf(value)));
  });
});
