import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Base64Url from "effect/encoding/Base64Url";

/** Without those that look like others, for who has to type one from a screen. */
const LETTERS = ["abcdefghijkmnpqrstuvwxyz", "ABCDEFGHJKLMNPQRSTUVWXYZ", "23456789"];
/** Those that sites take, and that mean nothing in an address or a shell. */
const SIGNS = "-_.+@%";
const KINDS = [...LETTERS, SIGNS];
const ALL = KINDS.join("");
export const USUAL_LENGTH = 20;

export interface PasswordShape {
  readonly length?: number;
}

/** A password that nobody has seen, with a letter of each kind, as sites ask for. */
export const makePassword = Effect.fnUntraced(function* ({ length = USUAL_LENGTH }: PasswordShape) {
  const random = yield* SecureRandom.SecureRandom;
  for (;;) {
    let password = "";
    while (password.length < length) {
      password += ALL.charAt(yield* random.intBetween(0, ALL.length, { halfOpen: true }));
    }
    // Made anew, as one that is mended would be a little less by chance.
    if (KINDS.every((kind) => password.split("").some((letter) => kind.includes(letter)))) {
      return Redacted.make(password);
    }
  }
}, Effect.provide(NodeCrypto.layerSecureRandom));

/** 32 bytes by chance, in letters that mean nothing anywhere. */
export const makeToken = Effect.fn("makeToken")(function* () {
  const random = yield* SecureRandom.SecureRandom;
  return Redacted.make(Base64Url.encode(yield* random.randomBytes(32)));
}, Effect.provide(NodeCrypto.layerSecureRandom));
