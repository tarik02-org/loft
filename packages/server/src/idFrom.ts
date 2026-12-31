import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";

/** A UUID that is always the same for the same words, so that what was made with it is found again. */
export const idFrom = (words: string) =>
  Effect.gen(function* () {
    const digest = yield* Digest.Digest;
    const hash = yield* Effect.orDie(digest.digestHex(Digest.sha256, new TextEncoder().encode(words)));
    return [
      hash.slice(0, 8),
      hash.slice(8, 12),
      `8${hash.slice(13, 16)}`,
      `8${hash.slice(17, 20)}`,
      hash.slice(20, 32),
    ].join("-");
  });
