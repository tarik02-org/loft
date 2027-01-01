import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { Rejected } from "@loft/domain/error";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Digest from "effect/crypto/Digest";
import * as Hex from "effect/encoding/Hex";
import * as OpenPgp from "openpgp";

import { RsaKey } from "./RsaKeys.ts";
import type { CredentialValue } from "./value.ts";

type GpgValue = Extract<CredentialValue, { readonly _tag: "Gpg" }>;

const Number = Schema.Uint8Array;
/** What there is of a key by its kind, as OpenPGP has it. */
const Ed25519 = Schema.Struct({ Q: Number, seed: Number });
const Curve25519 = Schema.Struct({ Q: Number, d: Number });
const readRsa = Schema.decodeUnknownEffect(RsaKey);
const readEd25519 = Schema.decodeUnknownEffect(Ed25519);
const readCurve25519 = Schema.decodeUnknownEffect(Curve25519);

/** One of the keys that a key of GPG consists of. `grip` is what `gpg` calls it when it asks an agent. */
export type GpgPart = { readonly grip: string } & (
  | { readonly _tag: "Rsa"; readonly numbers: RsaKey }
  | { readonly _tag: "Ed25519"; readonly seed: Uint8Array }
  | { readonly _tag: "X25519"; readonly secret: Uint8Array }
);

const encoder = new TextEncoder();
const joined = (...parts: ReadonlyArray<Uint8Array>) => new Uint8Array(Buffer.concat(parts));
/** A number of a curve as libgcrypt hashes it. */
const named = (name: string, bytes: Uint8Array) =>
  joined(encoder.encode(`(1:${name}${bytes.length}:`), bytes, encoder.encode(")"));
const fromHex = (text: string) => new Uint8Array(Buffer.from(text, "hex"));

const PRIME = "7fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffed";
const ORDER = "1000000000000000000000000000000014def9dea2f79cd65812631a5cf5d3ed";
const curve = (a: string, b: string, x: string, y: string) =>
  joined(
    named("p", fromHex(PRIME)),
    named("a", fromHex(a)),
    named("b", fromHex(b)),
    named("g", fromHex(`04${x}${y}`)),
    named("n", fromHex(ORDER)),
  );
const ED25519 = curve(
  "01",
  "2dfc9311d490018c7338bf8688861767ff8ff5b2bebe27548a14b235eca6874a",
  "216936d3cd6e53fec0a4e231fdd6dc5c692cc7609525a7b2c9562d608f25d51a",
  "6666666666666666666666666666666666666666666666666666666666666658",
);
const CURVE25519 = curve(
  "01db41",
  "01",
  "0000000000000000000000000000000000000000000000000000000000000009",
  "20ae19a1b8a086b4e01edd2c7748d14c923d4d7e6d7c61b229e9c5a27eced3d9",
);

/** As libgcrypt calls a key: a hash of its public numbers. */
const gripOf = Effect.fnUntraced(function* (bytes: Uint8Array) {
  const hash = yield* Effect.orDie((yield* Digest.Digest).digest(Digest.sha1, bytes));
  return Hex.encode(hash).toUpperCase();
});

type Packet = OpenPgp.PrivateKey["keyPacket"] | OpenPgp.Subkey["keyPacket"];
/** Without its private half: that stayed at home, or is on a card. */
const isEmpty = (packet: Packet) =>
  !("privateParams" in packet) || Object.keys(packet.privateParams ?? {}).length === 0;
const numbersOf = (packet: Packet) => ({
  ...packet.publicParams,
  ...("privateParams" in packet ? packet.privateParams : {}),
});

/** Nothing for a kind that Loft does not work with. */
const partOf = Effect.fnUntraced(function* (key: OpenPgp.PrivateKey | OpenPgp.Subkey) {
  const { algorithm, curve: name } = key.getAlgorithmInfo();
  const numbers = numbersOf(key.keyPacket);
  if (algorithm === "rsaEncryptSign" || algorithm === "rsaEncrypt" || algorithm === "rsaSign") {
    const rsa = yield* Effect.orDie(readRsa(numbers));
    // As a number that is not negative.
    const n = (rsa.n[0] ?? 0) > 0x7f ? joined(new Uint8Array(1), rsa.n) : rsa.n;
    return { _tag: "Rsa", grip: yield* gripOf(n), numbers: rsa } satisfies GpgPart;
  }
  if (algorithm === "eddsaLegacy" && name === "ed25519Legacy") {
    const { Q, seed } = yield* Effect.orDie(readEd25519(numbers));
    const grip = yield* gripOf(joined(ED25519, named("q", Q.subarray(1))));
    return { _tag: "Ed25519", grip, seed } satisfies GpgPart;
  }
  if (algorithm === "ecdh" && name === "curve25519Legacy") {
    const { Q, d } = yield* Effect.orDie(readCurve25519(numbers));
    const grip = yield* gripOf(joined(CURVE25519, named("q", Q.subarray(1))));
    // OpenPGP writes this one from its other end.
    return { _tag: "X25519", grip, secret: d.toReversed() } satisfies GpgPart;
  }
  return undefined;
});

const allOf = (key: OpenPgp.PrivateKey) => [key, ...key.subkeys].filter(({ keyPacket }) => !isEmpty(keyPacket));
const read = (armoredKey: string) => Effect.promise(() => OpenPgp.readPrivateKey({ armoredKey }));

/** What an agent works with. */
export const partsOf = Effect.fnUntraced(function* ({ privateKey }: Pick<GpgValue, "privateKey">) {
  const key = yield* read(Redacted.value(privateKey));
  const parts = yield* Effect.forEach(allOf(key), partOf);
  return parts.flatMap((part): ReadonlyArray<GpgPart> => (part === undefined ? [] : [part]));
}, Effect.provide(NodeCrypto.layerDigest));

const refused = (why: string) =>
  new Rejected({ reason: { _tag: "Invalid" }, detail: `This key can't be used: ${why}` });

/** A key as `gpg --export-secret-keys --armor` writes it. Its passphrase opens it now, and is not kept. */
export const importGpg = Effect.fnUntraced(function* (text: string, passphrase: string | null) {
  if (text.includes("BEGIN PGP PUBLIC KEY")) {
    return yield* refused("this is a public key, and the private one is needed: `gpg --armor --export-secret-keys`");
  }
  const [locked, ...more] = yield* Effect.tryPromise({
    try: () => OpenPgp.readPrivateKeys({ armoredKeys: text }),
    catch: () => refused("it's damaged or incomplete. Export it with `gpg --armor --export-secret-keys`"),
  });
  if (locked === undefined || more.length > 0) {
    return yield* refused("there are several. Export one, by its fingerprint");
  }
  if (!locked.isDecrypted() && (passphrase === null || passphrase === "")) {
    return yield* refused("it has a passphrase, which is needed once");
  }
  const key = locked.isDecrypted()
    ? locked
    : yield* Effect.tryPromise({
        try: () => OpenPgp.decryptKey({ privateKey: locked, passphrase: passphrase ?? "" }),
        catch: () => refused("the passphrase is another one"),
      });
  const there = allOf(key);
  if (there.length === 0) {
    return yield* refused("its private key is missing. It may be on a smart card, which Loft can't reach");
  }
  for (const one of there) {
    if ((yield* partOf(one)) === undefined) {
      const { algorithm, curve: name = "" } = one.getAlgorithmInfo();
      return yield* refused(
        `${one.getKeyID().toHex().toUpperCase()} in it is of the kind ${`${algorithm} ${name}`.trim()}. Loft works with RSA and Curve25519`,
      );
    }
  }
  return {
    _tag: "Gpg",
    privateKey: Redacted.make(key.armor()),
    publicKey: key.toPublic().armor(),
    fingerprint: key.getFingerprint().toUpperCase(),
  } satisfies GpgValue;
}, Effect.provide(NodeCrypto.layerDigest));

const HASH = String.raw`[0-9a-f]{40}(?:[0-9a-f]{24})?`;
const PERSON = String.raw`[^\n]*<[^\n]*> \d+ [+-]\d{4}\n`;
const COMMIT = new RegExp(`^tree ${HASH}\\n(?:parent ${HASH}\\n)*author ${PERSON}committer ${PERSON}`);
const TAG = new RegExp(`^object ${HASH}\\ntype [a-z]+\\ntag [^\\n]+\\ntagger ${PERSON}`);
/** Whether it begins as a commit or a tag of Git does, and so is nothing else that somebody could want signed. */
export const isGitObject = (text: string): boolean => COMMIT.test(text) || TAG.test(text);

/** A signature as Git keeps it. */
export const signDetached = Effect.fnUntraced(function* (privateKey: Redacted.Redacted, bytes: Uint8Array) {
  const signingKeys = yield* read(Redacted.value(privateKey));
  const message = yield* Effect.promise(() => OpenPgp.createMessage({ binary: bytes }));
  // Others have no use for a note of the library in each.
  const config = { nonDeterministicSignaturesViaNotation: false };
  return yield* Effect.promise(() => OpenPgp.sign({ message, signingKeys, detached: true, format: "armored", config }));
});
