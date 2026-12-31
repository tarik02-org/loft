import * as Duration from "effect/Duration";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Mac from "effect/crypto/Mac";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Base64Url from "effect/encoding/Base64Url";

const LASTS = Duration.toMillis("5 minutes");
const [TIME_BYTES, RANDOM_BYTES] = [8, 16];
const SIGNED_BYTES = TIME_BYTES + RANDOM_BYTES;

/**
 * What authenticators sign. Anyone may ask for one, so none is kept: each carries its end and the server's own
 * signature. Only those that were answered rightly are remembered, so that an answer counts once.
 */
export const makeChallenges = Effect.fn("makeChallenges")(function* () {
  const mac = yield* Mac.Mac;
  const random = yield* SecureRandom.SecureRandom;
  const key = yield* mac.generateKey(Mac.hmacSha256);
  const used = new Map<string, number>();

  return {
    issue: Effect.gen(function* () {
      const signed = new Uint8Array(SIGNED_BYTES);
      new DataView(signed.buffer).setFloat64(0, (yield* Clock.currentTimeMillis) + LASTS);
      signed.set(yield* random.randomBytes(RANDOM_BYTES), TIME_BYTES);
      return Base64Url.encode(Uint8Array.from([...signed, ...(yield* mac.sign(key, signed))]));
    }).pipe(Effect.orDie),
    /** Whether it is ours and new. To be asked once the answer to it was found right. */
    redeem: Effect.fnUntraced(function* (challenge: string) {
      const bytes = Result.getOrElse(Base64Url.decode(challenge), () => new Uint8Array());
      if (bytes.length <= SIGNED_BYTES) {
        return false;
      }
      const now = yield* Clock.currentTimeMillis;
      const signed = bytes.slice(0, SIGNED_BYTES);
      const expiresAt = new DataView(signed.buffer).getFloat64(0);
      if (!(yield* Effect.orDie(mac.verify(key, bytes.slice(SIGNED_BYTES), signed))) || expiresAt <= now) {
        return false;
      }
      for (const [old, at] of used) {
        if (at <= now) {
          used.delete(old);
        }
      }
      if (used.has(challenge)) {
        return false;
      }
      used.set(challenge, expiresAt);
      return true;
    }),
  };
});
