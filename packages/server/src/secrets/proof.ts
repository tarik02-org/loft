import type { Proof } from "@loft/plugin/Proof";
import type { HookRequest, TimedSignature } from "@loft/plugin/server/Hook";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as Digest from "effect/crypto/Digest";
import * as Mac from "effect/crypto/Mac";
import * as Base64 from "effect/encoding/Base64";
import * as Hex from "effect/encoding/Hex";

const bytesOf = (text: string) => new TextEncoder().encode(text);

/** How far the time that somebody signed may be from now. */
const SIGNED_WITHIN_S = 5 * 60;

/** Whether a request knows the secret. */
export const isProven = Effect.fn("isProven")(function* (
  proof: Proof | TimedSignature,
  secret: Redacted.Redacted,
  { headers, body }: Pick<HookRequest, "headers" | "body">,
) {
  const mac = yield* Mac.Mac;
  const digest = yield* Digest.Digest;
  const said = headers[proof.header.toLowerCase()]?.trim();
  // An empty secret is one that everybody knows.
  if (said === undefined || Redacted.value(secret) === "") {
    return false;
  }
  const isSignedBy = Effect.fnUntraced(function* (signature: Result.Result<Uint8Array, unknown>, signed: Uint8Array) {
    const key = yield* Mac.key(Mac.hmacSha256, bytesOf(Redacted.value(secret)));
    return Result.isSuccess(signature) && (yield* mac.verify(key, signature.success, signed));
  });
  return yield* Match.valueTags(proof, {
    Signature: ({ prefix, encoding }) =>
      Effect.gen(function* () {
        if (!said.startsWith(prefix)) {
          return false;
        }
        return yield* isSignedBy((encoding === "hex" ? Hex : Base64).decode(said.slice(prefix.length)), body);
      }),
    TimedSignature: ({ prefix, timeHeader, before }) =>
      Effect.gen(function* () {
        const time = headers[timeHeader.toLowerCase()] ?? "";
        const now = (yield* Clock.currentTimeMillis) / 1000;
        if (!said.startsWith(prefix) || !/^\d{1,12}$/.test(time) || Math.abs(now - Number(time)) > SIGNED_WITHIN_S) {
          return false;
        }
        const start = bytesOf(before(time));
        const signed = new Uint8Array(start.length + body.length);
        signed.set(start);
        signed.set(body, start.length);
        return yield* isSignedBy(Hex.decode(said.slice(prefix.length)), signed);
      }),
    // Of the same length as hashes, so that how long it takes tells nothing.
    Token: () =>
      Effect.zipWith(
        digest.digest(Digest.sha256, bytesOf(said)),
        digest.digest(Digest.sha256, bytesOf(Redacted.value(secret))),
        Mac.timingSafeEqual,
      ),
  });
}, Effect.orDie);
