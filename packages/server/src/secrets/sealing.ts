import * as Bytes from "effect/Bytes";
import * as Effect from "effect/Effect";
import * as Aead from "effect/crypto/Aead";
import * as SecureRandom from "effect/crypto/SecureRandom";

const { nonceLength } = Aead.aes256Gcm;

const boundTo = (place: string) => new TextEncoder().encode(place);

/** Encrypts bytes for one place: what is moved to another one does not open there. */
export const makeSealing = Effect.fn("makeSealing")(function* () {
  const aead = yield* Aead.Aead;
  const random = yield* SecureRandom.SecureRandom;
  return {
    seal: Effect.fn("Sealing.seal")(function* (key: Aead.Key, bytes: Uint8Array, place: string) {
      const nonce = yield* random.randomBytes(nonceLength);
      const sealed = yield* aead.encrypt(key, bytes, { nonce, aad: boundTo(place) });
      return Bytes.concat([nonce, sealed]);
    }, Effect.orDie),
    open: (key: Aead.Key, sealed: Uint8Array, place: string) =>
      aead.decrypt(key, sealed.subarray(nonceLength), {
        nonce: sealed.subarray(0, nonceLength),
        aad: boundTo(place),
      }),
  };
});
