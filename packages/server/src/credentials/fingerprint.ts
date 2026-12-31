import * as Effect from "effect/Effect";
import * as Digest from "effect/crypto/Digest";
import * as Base64 from "effect/encoding/Base64";

/** As OpenSSH shows a public key. */
export const fingerprintOf = Effect.fnUntraced(function* (key: Uint8Array) {
  const hash = yield* Effect.orDie((yield* Digest.Digest).digest(Digest.sha256, key));
  return `SHA256:${Base64.encode(hash).replace(/=+$/, "")}`;
});
