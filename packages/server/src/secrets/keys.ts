import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Aead from "effect/crypto/Aead";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Base64 from "effect/encoding/Base64";

import { Secrets } from "./Secrets.ts";

/**
 * Keys for what is kept encrypted. The server's own key seals only these: it can be replaced without writing again all
 * that they encrypt, and what one of them encrypts cannot be read any more once it is forgotten. `place` names what the
 * key is for.
 */
export const makeKeys = Effect.fn("makeKeys")(function* () {
  const random = yield* SecureRandom.SecureRandom;
  const secrets = yield* Secrets;
  return {
    /** A new one, sealed. */
    fresh: Effect.fn("Keys.fresh")(function* (place: string) {
      const bytes = yield* random.randomBytes(Aead.aes256Gcm.keyLength);
      return yield* secrets.seal(Redacted.make(Base64.encode(bytes)), place);
    }),
    open: Effect.fn("Keys.open")(function* (sealed: Uint8Array, place: string) {
      const text = Redacted.value(yield* secrets.open(sealed, place));
      return yield* Aead.key(Aead.aes256Gcm, yield* Effect.fromResult(Base64.decode(text)));
    }, Effect.orDie),
  };
});
