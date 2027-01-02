import * as Effect from "effect/Effect";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Base64Url from "effect/encoding/Base64Url";

/** A secret that cannot be guessed, unlike a password: a fast hash is enough to store it. */
export const newSecret = Effect.gen(function* () {
  return Base64Url.encode(yield* (yield* SecureRandom.SecureRandom).randomBytes(32));
});

export const hashSecret = Effect.fnUntraced(function* (secret: string) {
  return yield* (yield* Digest.Digest).digestHex(Digest.sha256, new TextEncoder().encode(secret));
});

/** Both for a service, which asks nobody else for what they need. */
export const makeSecretMaking = Effect.fn("makeSecretMaking")(function* () {
  const services = yield* Effect.context<Digest.Digest | SecureRandom.SecureRandom>();
  return {
    fresh: Effect.provideContext(newSecret, services),
    hashOf: (secret: string) => Effect.provideContext(hashSecret(secret), services),
  };
});
