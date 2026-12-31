import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

/** A private key by its numbers, as OpenPGP has them: `u` is the inverse of `p` modulo `q`. */
export const RsaKey = Schema.Struct({
  n: Schema.Uint8Array,
  e: Schema.Uint8Array,
  d: Schema.Uint8Array,
  p: Schema.Uint8Array,
  q: Schema.Uint8Array,
  u: Schema.Uint8Array,
});
export type RsaKey = typeof RsaKey.Type;

/** The bare step of RSA, for programs that hash and unpack by themselves. All else signs and opens with `effect/crypto`. */
export class RsaKeys extends Context.Service<
  RsaKeys,
  {
    /** Signs by PKCS #1 what names a hash and has it, and does not hash it again. */
    readonly sign: (key: RsaKey, digestInfo: Uint8Array) => Effect.Effect<Uint8Array>;
    /** What was encrypted for the key, as long as `n` and with what fills it. Nothing for what cannot be for this key. */
    readonly open: (key: RsaKey, sealed: Uint8Array) => Effect.Effect<Uint8Array | undefined>;
  }
>()("@loft/server/credentials/RsaKeys") {}
