import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Digest from "effect/crypto/Digest";
import * as Signature from "effect/crypto/Signature";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { expect, it } from "@effect/vitest";

import { LOFT_KEYS } from "@loft/domain/Signed";

import { codeOf, framed, ProgramWord, ServerWord, signedBytes, unframed } from "../src/environments/linkWords.ts";

const run = <A, E>(effect: Effect.Effect<A, E, Layer.Success<typeof Services>>) => Effect.provide(effect, Services);
const Services = Layer.merge(NodeServices.layer, NodeCrypto.layer);

/** Loft Link's tests read the same files. */
const example = (name: string) =>
  Effect.gen(function* () {
    const file = (yield* Path.Path).resolve(import.meta.dirname, "../../../crates/cli/protocol", name);
    return yield* (yield* FileSystem.FileSystem).readFileString(file);
  });
const decodeExamples = Schema.decodeEffect(Schema.fromJsonString(Schema.Array(Schema.Unknown)));
const Pairing = Schema.Struct({
  key: Schema.String,
  origin: Schema.String,
  server: Schema.String,
  challenge: Schema.String,
  signature: Schema.Uint8ArrayFromBase64,
  /** Of a Loft that answers with a key of its own. */
  pin: Schema.String,
  pinned: Schema.Uint8ArrayFromBase64,
  /** The next key, and what both have signed with that in it. */
  nextKey: Schema.String,
  nextSignature: Schema.Uint8ArrayFromBase64,
  former: Schema.Uint8ArrayFromBase64,
  code: Schema.String,
});
const decodePairing = Schema.decodeEffect(Schema.fromJsonString(Pairing));
const decodeBase64 = Schema.decodeEffect(Schema.Uint8ArrayFromBase64);

it.live.each([
  { name: "server.json", word: ServerWord },
  { name: "program.json", word: ProgramWord },
])("has each word of $name as the example has it", ({ name, word }) =>
  Effect.gen(function* () {
    const [decode, encode] = [Schema.decodeUnknownEffect(word), Schema.encodeEffect(word)];
    const kinds = yield* run(
      Effect.gen(function* () {
        const examples = yield* decodeExamples(yield* example(name));
        return yield* Effect.forEach(examples, (one) =>
          Effect.gen(function* () {
            const decoded = yield* decode(one);
            expect(yield* encode(decoded)).toEqual(one);
            return decoded.type;
          }),
        );
      }),
    );
    const known = word.members
      .flatMap((member) => member.fields.type.ast)
      .flatMap((ast) => {
        const all = ast._tag === "Union" ? ast.types : [ast];
        return all.map(({ literal }) => literal);
      });
    expect(new Set(kinds)).toEqual(new Set(known));
  }),
);

it.live("checks a signature and works out a code as Loft Link does", () =>
  run(
    Effect.gen(function* () {
      const pairing = yield* decodePairing(yield* example("pairing.json"));
      const bytes = yield* decodeBase64(pairing.key);
      const key = yield* Signature.publicKey(Signature.ed25519, bytes);
      const { verify } = yield* Signature.Signature;
      expect(yield* verify(key, pairing.signature, signedBytes({ origin: pairing.origin }, pairing))).toBe(true);
      const signed = signedBytes(pairing, pairing);
      expect(yield* verify(key, pairing.pinned, signed)).toBe(true);
      expect(yield* verify(key, pairing.signature, signed)).toBe(false);
      expect(yield* verify(key, pairing.signature, signedBytes({ origin: "https://other.example.com" }, pairing))).toBe(
        false,
      );
      const nextBytes = yield* decodeBase64(pairing.nextKey);
      const withNext = signedBytes({ origin: pairing.origin }, pairing, pairing.nextKey);
      expect(yield* verify(key, pairing.former, withNext)).toBe(true);
      const next = yield* Signature.publicKey(Signature.ed25519, nextBytes);
      expect(yield* verify(next, pairing.nextSignature, withNext)).toBe(true);
      expect(yield* codeOf(yield* Digest.Digest, pairing.key, pairing)).toBe(pairing.code);
    }),
  ),
);

it("puts the number of a channel before its bytes", () => {
  const all = framed(258, new Uint8Array([7, 8]));
  expect([...all]).toEqual([0, 0, 1, 2, 7, 8]);
  // As it comes out of a larger piece of memory.
  const within = new Uint8Array([9, ...all]).subarray(1);
  expect(unframed(within)).toEqual({ id: 258, bytes: new Uint8Array([7, 8]) });
  expect(unframed(new Uint8Array(3))).toBeUndefined();
});

it.live("goes by the same keys of Loft on both sides", () =>
  Effect.gen(function* () {
    expect(yield* run(Effect.flatMap(example("keys.json"), decodeExamples))).toEqual(LOFT_KEYS);
  }),
);
