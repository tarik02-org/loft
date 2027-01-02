import { constants, createPrivateKey, privateDecrypt, privateEncrypt } from "node:crypto";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import { RsaKeys } from "../credentials/RsaKeys.ts";
import type { RsaKey } from "../credentials/RsaKeys.ts";

const numberOf = (bytes: Uint8Array): bigint => BigInt(`0x${Buffer.from(bytes).toString("hex")}`);
const textOf = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64url");
/** The part of `d` that goes with one of the primes. */
const partFor = (prime: Uint8Array, d: Uint8Array) => {
  const part = (numberOf(d) % (numberOf(prime) - 1n)).toString(16);
  return textOf(Buffer.from(part.padStart(prime.length * 2, "0"), "hex"));
};

const keyOf = ({ n, e, d, p, q, u }: RsaKey) =>
  createPrivateKey({
    format: "jwk",
    key: {
      kty: "RSA",
      n: textOf(n),
      e: textOf(e),
      d: textOf(d),
      // The other way round than in OpenPGP, as the inverse here is that of the second prime.
      p: textOf(q),
      q: textOf(p),
      dp: partFor(q, d),
      dq: partFor(p, d),
      qi: textOf(u),
    },
  });

/** As long as `n`, which OpenSSL wants. Nothing for a longer number. */
const fitted = (bytes: Uint8Array, length: number): Buffer | undefined => {
  const first = bytes.findIndex((byte) => byte !== 0);
  const number = bytes.subarray(first === -1 ? bytes.length : first);
  return number.length > length ? undefined : Buffer.concat([Buffer.alloc(length - number.length), number]);
};

const sign = Effect.fnUntraced(function* (key: RsaKey, digestInfo: Uint8Array) {
  return yield* Effect.sync(() =>
    privateEncrypt({ key: keyOf(key), padding: constants.RSA_PKCS1_PADDING }, digestInfo),
  );
});

const open = Effect.fnUntraced(function* (key: RsaKey, sealed: Uint8Array) {
  const input = fitted(sealed, key.n.length);
  if (input === undefined) {
    return undefined;
  }
  const privateKey = yield* Effect.sync(() => keyOf(key));
  // It refuses a number that is not below `n`.
  return yield* Effect.try(() => privateDecrypt({ key: privateKey, padding: constants.RSA_NO_PADDING }, input)).pipe(
    Effect.option,
    Effect.map(Option.getOrUndefined),
  );
});

/** By the OpenSSL that is in Node. */
export const layer = Layer.succeed(RsaKeys, RsaKeys.of({ sign, open }));
