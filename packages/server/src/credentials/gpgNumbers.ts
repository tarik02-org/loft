import { ed25519, x25519 } from "@noble/curves/ed25519.js";
import * as Effect from "effect/Effect";

import type { GpgPart } from "./gpgKeys.ts";
import { RsaKeys } from "./RsaKeys.ts";

// What an agent does for `gpg`: it computes with a private key and knows nothing of messages.

/** By the numbers that `gpg` has for them: what goes before a hash in a signature of RSA. */
const HASHES: ReadonlyMap<number, { readonly length: number; readonly before: string }> = new Map([
  [8, { length: 32, before: "3031300d060960864801650304020105000420" }],
  [9, { length: 48, before: "3041300d060960864801650304020205000430" }],
  [10, { length: 64, before: "3051300d060960864801650304020305000440" }],
]);

export const isKnownHash = (algorithm: number, hash: Uint8Array): boolean =>
  HASHES.get(algorithm)?.length === hash.length;

export type Signed =
  | { readonly _tag: "Rsa"; readonly s: Uint8Array }
  | { readonly _tag: "Ed25519"; readonly r: Uint8Array; readonly s: Uint8Array };

/** Nothing for a key that does not sign. */
export const signHash = Effect.fnUntraced(function* (part: GpgPart, algorithm: number, hash: Uint8Array) {
  switch (part._tag) {
    case "X25519":
      return undefined;
    case "Ed25519": {
      const signature = ed25519.sign(hash, part.seed);
      return { _tag: "Ed25519", r: signature.slice(0, 32), s: signature.slice(32) } satisfies Signed;
    }
    case "Rsa": {
      const named = Buffer.concat([Buffer.from(HASHES.get(algorithm)?.before ?? "", "hex"), hash]);
      return { _tag: "Rsa", s: yield* (yield* RsaKeys).sign(part.numbers, named) } satisfies Signed;
    }
  }
});

/** What somebody has encrypted, as it comes from `gpg`. */
export type Sealed =
  | { readonly _tag: "Rsa"; readonly a: Uint8Array }
  | { readonly _tag: "Ecdh"; readonly e: Uint8Array };

/** `gpg` unpacks it itself. Nothing for a key that does not open this. */
export const openSealed = Effect.fnUntraced(function* (part: GpgPart, sealed: Sealed) {
  if (part._tag === "Rsa" && sealed._tag === "Rsa") {
    const opened = yield* (yield* RsaKeys).open(part.numbers, sealed.a);
    return opened?.subarray(
      Math.max(
        0,
        opened.findIndex((byte) => byte !== 0),
      ),
    );
  }
  if (part._tag === "X25519" && sealed._tag === "Ecdh" && sealed.e.length === 33 && sealed.e[0] === 0x40) {
    return new Uint8Array([0x40, ...x25519.getSharedSecret(part.secret, sealed.e.subarray(1))]);
  }
  return undefined;
});
