import { ask, makeAtomically, orDieAway } from "@loft/database/Store";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as KeyFormat from "effect/crypto/KeyFormat";
import * as Signature from "effect/crypto/Signature";
import * as Base64 from "effect/encoding/Base64";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Jwk from "effect/jose/Jwk";

import { PUSH_KEY_PLACE } from "../secrets/places.ts";
import { Secrets } from "../secrets/Secrets.ts";
import { NotificationStore } from "./NotificationStore.ts";
import type { ServerPair } from "./webPush.ts";

export interface ServerKey {
  readonly pair: Effect.Effect<ServerPair>;
}

/** The pair of all servers on one database: made once, as every browser is tied to it. */
export const makeServerKey = Effect.fn("makeServerKey")(function* () {
  const store = yield* NotificationStore;
  const secrets = yield* Secrets;
  const signature = yield* Signature.Signature;
  const atomically = yield* makeAtomically();

  const make = Effect.fn("make")(function* () {
    const { publicKey, privateKey } = yield* Effect.orDie(signature.generateKeyPair(Signature.ecdsaP256));
    const kept = Base64.encode(yield* Effect.orDie(KeyFormat.encode(KeyFormat.pkcs8, privateKey)));
    yield* ask(
      store.addKey({
        public: Base64Url.encode(yield* Effect.orDie(Signature.toBytes(publicKey))),
        sealed: yield* secrets.seal(Redacted.make(kept), PUSH_KEY_PLACE),
      }),
    );
  });

  const open = Effect.gen(function* () {
    const found = yield* ask(store.key);
    if (found === undefined) {
      return undefined;
    }
    const kept = yield* secrets.open(found.sealed, PUSH_KEY_PLACE).pipe(
      Effect.catchTag("SealBroken", () =>
        // The server has another key for its secrets than it had. Browsers get a new address by themselves, when the
        // app is opened there.
        Effect.logWarning("The key for notifications does not open, and is made anew").pipe(
          Effect.andThen(orDieAway(atomically(store.dropKey(found)))),
          Effect.as(undefined),
        ),
      ),
    );
    if (kept === undefined) {
      return undefined;
    }
    const bytes = yield* Effect.fromResult(Base64.decode(Redacted.value(kept)));
    const privateKey = yield* Jwk.importPkcs8(Redacted.make(bytes), "ES256");
    return { public: found.public, privateKey };
  }).pipe(Effect.orDie);

  const pair: Effect.Effect<ServerPair> = Effect.gen(function* () {
    let found = yield* open;
    while (found === undefined) {
      yield* make();
      found = yield* open;
    }
    return found;
  });
  return { pair } satisfies ServerKey;
});
