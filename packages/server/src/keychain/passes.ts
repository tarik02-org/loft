import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Mac from "effect/crypto/Mac";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Result from "effect/Result";

/** From the proof on, however often it is used. */
export const PASS_LASTS = Duration.toMillis("2 minutes");
const TIME_BYTES = 8;

const signedFor = (until: number, what: string) => {
  const text = new TextEncoder().encode(what);
  const signed = new Uint8Array(TIME_BYTES + text.length);
  new DataView(signed.buffer).setFloat64(0, until);
  signed.set(text, TIME_BYTES);
  return signed;
};

/**
 * Has one proof do for several things that belong together, for a short time. Nothing is kept: a pass carries its end, and
 * is signed for `what` it is good for, with a key that this process alone has. After a restart, one is asked again.
 */
export const makePasses = Effect.fn("makePasses")(function* () {
  const mac = yield* Mac.Mac;
  const key = yield* mac.generateKey(Mac.hmacSha256);
  return {
    issue: Effect.fnUntraced(function* (what: string) {
      const until = (yield* Clock.currentTimeMillis) + PASS_LASTS;
      const signed = signedFor(until, what);
      const signature = yield* mac.sign(key, signed);
      return {
        pass: Base64Url.encode(Uint8Array.from([...signed.subarray(0, TIME_BYTES), ...signature])),
        lasts: PASS_LASTS,
      };
    }, Effect.orDie),
    isGood: Effect.fnUntraced(function* (pass: string, what: string) {
      const bytes = Result.getOrElse(Base64Url.decode(pass), () => new Uint8Array());
      if (bytes.length <= TIME_BYTES) {
        return false;
      }
      const until = new DataView(bytes.slice(0, TIME_BYTES).buffer).getFloat64(0);
      const isOurs = yield* mac.verify(key, bytes.slice(TIME_BYTES), signedFor(until, what));
      return isOurs && until > (yield* Clock.currentTimeMillis);
    }, Effect.orDie),
  };
});
