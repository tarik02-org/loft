import type { CredentialRef } from "@loft/domain/Credential";
import * as Effect from "effect/Effect";
import type * as Redacted from "effect/Redacted";

import { REFUSALS, serveAssuan } from "./assuan.ts";
import type { Obey } from "./assuan.ts";
import { isGitObject, partsOf, signDetached } from "./gpgKeys.ts";
import type { GpgPart } from "./gpgKeys.ts";
import { isKnownHash, openSealed, signHash } from "./gpgNumbers.ts";
import type { Sealed, Signed } from "./gpgNumbers.ts";
import { RsaKeys } from "./RsaKeys.ts";

// As much of the protocol of `gpg-agent` as signing and opening take. The program gets a number, and the key stays here.

const LONGEST_SEALED = 4096;
/** Far longer than any message of a commit. */
const LONGEST_OBJECT = 1024 * 1024;

interface GpgKey {
  readonly ref: CredentialRef;
  readonly privateKey: Redacted.Redacted;
}
/** `gpg` does not say what of. */
type GpgDoes = "sign" | "open";
/** Decides about each, however long that takes: `gpg` waits. */
export type MayUseGpg = (ref: CredentialRef, does: GpgDoes) => Effect.Effect<boolean>;

/** An expression of libgcrypt: `(7:enc-val(3:rsa(1:a…)))`. */
type Expression = Buffer | ReadonlyArray<Expression>;

function readExpression(bytes: Buffer): Expression | undefined {
  let position = 0;
  const read = (depth: number): Expression | undefined => {
    if (bytes[position] === 0x28 && depth < 8) {
      position += 1;
      const all: Array<Expression> = [];
      while (position < bytes.length && bytes[position] !== 0x29) {
        const one = read(depth + 1);
        if (one === undefined) {
          return undefined;
        }
        all.push(one);
      }
      position += 1;
      return all;
    }
    const [, digits] = /^(\d{1,6}):/.exec(bytes.toString("latin1", position, position + 8)) ?? [];
    if (digits === undefined) {
      return undefined;
    }
    const from = position + digits.length + 1;
    position = from + Number(digits);
    return position > bytes.length ? undefined : bytes.subarray(from, position);
  };
  return read(0);
}

/** The value behind a name, wherever it is. */
const valueOf = (expression: Expression, name: string): Buffer | undefined => {
  if (Buffer.isBuffer(expression)) {
    return undefined;
  }
  const [first, second] = expression;
  if (Buffer.isBuffer(first) && first.toString("latin1") === name && Buffer.isBuffer(second)) {
    return second;
  }
  for (const one of expression) {
    const found = valueOf(one, name);
    if (found !== undefined) {
      return found;
    }
  }
  return undefined;
};

const sealedIn = (part: GpgPart, bytes: Buffer): Sealed | undefined => {
  const expression = readExpression(bytes);
  const value = expression === undefined ? undefined : valueOf(expression, part._tag === "Rsa" ? "a" : "e");
  return value === undefined ? undefined : part._tag === "Rsa" ? { _tag: "Rsa", a: value } : { _tag: "Ecdh", e: value };
};

const atom = (bytes: Uint8Array) => Buffer.concat([Buffer.from(`${bytes.length}:`), bytes]);
const list = (...parts: ReadonlyArray<Uint8Array>) => Buffer.concat([Buffer.from("("), ...parts, Buffer.from(")")]);
const word = (text: string) => atom(Buffer.from(text));
/** A number that is not negative. */
const positive = (bytes: Uint8Array) => ((bytes[0] ?? 0) > 0x7f ? Buffer.concat([Buffer.alloc(1), bytes]) : bytes);

const signatureOf = (signed: Signed): Buffer =>
  signed._tag === "Rsa"
    ? list(word("sig-val"), list(word("rsa"), list(word("s"), atom(positive(signed.s)))))
    : list(word("sig-val"), list(word("eddsa"), list(word("r"), atom(signed.r)), list(word("s"), atom(signed.s))));

interface Known {
  readonly ref: CredentialRef;
  readonly part: GpgPart;
}

/**
 * What `gpg` finds at the socket in its home, until the scope closes. Whoever reaches it can have done what `mayUse` lets
 * them, and cannot get, change or add keys. `version` is that of the `gpg` there, which complains of an older agent.
 */
export const serveGpgAgent = Effect.fn("serveGpgAgent")(function* (
  path: string,
  {
    keys,
    version,
    mayUse,
  }: { readonly keys: ReadonlyArray<GpgKey>; readonly version: string; readonly mayUse: MayUseGpg },
) {
  const rsa = yield* RsaKeys;
  const known = (yield* Effect.forEach(keys, (key) =>
    Effect.map(partsOf(key), (parts) => parts.map((part): Known => ({ ref: key.ref, part }))),
  )).flat();
  const find = (grip: string) => known.find(({ part }) => part.grip === grip.toUpperCase());

  yield* serveAssuan(path, () => {
    let chosen: Known | undefined;
    let hash: { readonly algorithm: number; readonly bytes: Uint8Array } | undefined;
    const choose = (rest: string) => {
      chosen = find(rest.trim());
      return chosen === undefined ? REFUSALS.noSecretKey : Effect.void;
    };
    const obey: Obey = Effect.fnUntraced(
      function* (command, rest, { data, inquire, status }) {
        switch (command) {
          case "RESET":
            [chosen, hash] = [undefined, undefined];
            return;
          case "NOP":
          case "OPTION":
          // The words that `gpg` has for a person. Any program there can say others, so nobody is shown them.
          case "SETKEYDESC":
            return;
          case "GETINFO":
            yield* rest === "version" ? data(Buffer.from(version)) : REFUSALS.forbidden;
            return;
          case "HAVEKEY":
            if (rest.startsWith("--list")) {
              yield* data(Buffer.from(known.map(({ part }) => part.grip).join(""), "hex"));
            } else if (!rest.split(/\s+/).some((grip) => find(grip) !== undefined)) {
              return yield* REFUSALS.noSecretKey;
            }
            return;
          case "KEYINFO": {
            const asked = rest.split(/\s+/).filter((one) => !one.startsWith("--"));
            const all = rest.includes("--list") ? known : asked.flatMap((grip) => find(grip) ?? []);
            if (all.length === 0) {
              return yield* REFUSALS.noSecretKey;
            }
            for (const { part } of all) {
              yield* status(`KEYINFO ${part.grip} D - - - C - - -`);
            }
            return;
          }
          case "SIGKEY":
          case "SETKEY":
            yield* choose(rest);
            return;
          case "SETHASH": {
            const [, algorithm, text] = /^(\d+)\s+([0-9a-f]+)$/i.exec(rest.trim()) ?? [];
            const bytes = Buffer.from(text ?? "", "hex");
            if (algorithm === undefined || !isKnownHash(Number(algorithm), bytes)) {
              return yield* REFUSALS.notSupported;
            }
            hash = { algorithm: Number(algorithm), bytes };
            return;
          }
          case "PKSIGN": {
            if (chosen === undefined || hash === undefined) {
              return yield* REFUSALS.wrong;
            }
            const { ref, part } = chosen;
            const { algorithm, bytes } = hash;
            if (part._tag === "X25519") {
              return yield* REFUSALS.notSupported;
            }
            if (!(yield* mayUse(ref, "sign"))) {
              return yield* REFUSALS.cancelled;
            }
            const signed = yield* signHash(part, algorithm, bytes);
            yield* signed === undefined ? REFUSALS.notSupported : data(signatureOf(signed));
            return;
          }
          case "PKDECRYPT": {
            if (chosen === undefined) {
              return yield* REFUSALS.wrong;
            }
            const { ref, part } = chosen;
            // Newer ones may ask for a way that only their own agent has.
            if (rest.trim() !== "" || part._tag === "Ed25519") {
              return yield* REFUSALS.notSupported;
            }
            yield* status(`INQUIRE_MAXLEN ${LONGEST_SEALED}`);
            const sealed = sealedIn(part, yield* inquire("CIPHERTEXT", LONGEST_SEALED));
            if (sealed === undefined) {
              return yield* REFUSALS.wrong;
            }
            if (!(yield* mayUse(ref, "open"))) {
              return yield* REFUSALS.cancelled;
            }
            const opened = yield* openSealed(part, sealed);
            yield* opened === undefined ? REFUSALS.wrong : data(list(word("value"), atom(opened)));
            return;
          }
          case "SCD":
            return yield* REFUSALS.notSupported;
          // They would change keys, or take them away.
          case "EXPORT_KEY":
          case "IMPORT_KEY":
          case "GENKEY":
          case "DELETE_KEY":
          case "PASSWD":
          case "KEYWRAP_KEY":
          case "GET_PASSPHRASE":
          case "PRESET_PASSPHRASE":
          case "KILLAGENT":
          case "RELOADAGENT":
            return yield* REFUSALS.forbidden;
          default:
            return yield* REFUSALS.unknown;
        }
      },
      Effect.provideService(RsaKeys, rsa),
    );
    return obey;
  });
});

/**
 * Signs what Git gives it, which is a commit or a tag, or it is refused: `gpg` would only pass on a hash, which may be of
 * anything. So the text comes here, and all of the signature is made here.
 */
export const serveGitSigning = Effect.fn("serveGitSigning")(function* (
  path: string,
  { privateKey }: Pick<GpgKey, "privateKey">,
  maySign: Effect.Effect<boolean>,
) {
  yield* serveAssuan(path, () =>
    Effect.fnUntraced(function* (command, _rest, { data, inquire }) {
      if (command !== "SIGN") {
        return yield* command === "OPTION" || command === "RESET" ? Effect.void : REFUSALS.unknown;
      }
      const object = yield* inquire("OBJECT", LONGEST_OBJECT);
      if (!isGitObject(object.toString("utf8"))) {
        return yield* REFUSALS.forbidden;
      }
      if (!(yield* maySign)) {
        return yield* REFUSALS.cancelled;
      }
      yield* data(Buffer.from(yield* signDetached(privateKey, object)));
      return undefined;
    }),
  );
});
