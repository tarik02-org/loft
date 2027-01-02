import * as Effect from "effect/Effect";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Hex from "effect/encoding/Hex";

const LETTERS = "abcdefghijklmnopqrstuvwxyz";

/** What nobody can guess. */
export const makeSecrets = Effect.fn("makeSecrets")(function* () {
  const random = yield* SecureRandom.SecureRandom;
  const digest = yield* Digest.Digest;
  return {
    id: random.uuidV4(),
    fresh: Effect.map(random.randomBytes(24), Hex.encode),
    letters: (count: number) =>
      Effect.map(random.randomBytes(count), (bytes) =>
        Array.from(bytes, (byte) => LETTERS.charAt(byte % LETTERS.length)).join(""),
      ),
    hashOf: (secret: string) => digest.digestHex(Digest.sha256, new TextEncoder().encode(secret)),
  };
});
