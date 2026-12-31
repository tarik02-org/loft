import type { PushAddress } from "@loft/domain/Notification";
import * as Bytes from "effect/Bytes";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Aead from "effect/crypto/Aead";
import * as Kdf from "effect/crypto/Kdf";
import * as KeyAgreement from "effect/crypto/KeyAgreement";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Base64Url from "effect/encoding/Base64Url";
import type * as Jwk from "effect/jose/Jwk";
import * as Jwt from "effect/jose/Jwt";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

const utf8 = (text: string) => new TextEncoder().encode(text);
const NOTHING = new Uint8Array();

const SALT_LENGTH = 16;
/** Whole messages are one record, and no push service takes more than this. */
const RECORD_SIZE = 4096;
/** Said after the last byte, by RFC 8188. */
const LAST_RECORD = Uint8Array.of(2);

/** What is another one for each message. A test gives those that the standard gives. */
interface Fresh {
  readonly sender: KeyAgreement.KeyPair<typeof KeyAgreement.ecdhP256>;
  readonly salt: Uint8Array;
}

const fresh = Effect.gen(function* () {
  return {
    sender: yield* (yield* KeyAgreement.KeyAgreement).generateKeyPair(KeyAgreement.ecdhP256),
    salt: yield* (yield* SecureRandom.SecureRandom).randomBytes(SALT_LENGTH),
  };
});

/** Encrypts a message for one browser, by RFC 8291: the push service that brings it there cannot read it. */
export const encryptFor = Effect.fn("encryptFor")(function* (
  { p256dh, auth }: Pick<PushAddress, "p256dh" | "auth">,
  message: string,
  given?: Fresh,
) {
  const { sender, salt } = given ?? (yield* fresh);
  const kdf = yield* Kdf.Kdf;
  const receiver = yield* Effect.fromResult(Base64Url.decode(p256dh));
  const own = yield* KeyAgreement.toBytes(sender.publicKey);
  const shared = yield* (yield* KeyAgreement.KeyAgreement).deriveSharedSecret(
    sender.privateKey,
    yield* KeyAgreement.publicKey(KeyAgreement.ecdhP256, receiver),
  );
  const secret = yield* kdf.derive(Kdf.hkdfSha256, shared, {
    salt: yield* Effect.fromResult(Base64Url.decode(auth)),
    info: Bytes.concat([utf8("WebPush: info\0"), receiver, own]),
    length: 32,
  });
  const derive = (info: string, length: number) =>
    kdf.derive(Kdf.hkdfSha256, secret, { salt, info: utf8(info), length });
  const { keyLength, nonceLength } = Aead.aes128Gcm;
  const key = yield* Aead.key(Aead.aes128Gcm, yield* derive("Content-Encoding: aes128gcm\0", keyLength));
  const nonce = yield* derive("Content-Encoding: nonce\0", nonceLength);
  const sealed = yield* (yield* Aead.Aead).encrypt(key, Bytes.concat([utf8(message), LAST_RECORD]), {
    nonce,
    aad: NOTHING,
  });
  const sizes = new DataView(new ArrayBuffer(5));
  sizes.setUint32(0, RECORD_SIZE);
  sizes.setUint8(4, own.length);
  return Bytes.concat([salt, new Uint8Array(sizes.buffer), own, sealed]);
});

/** The server's own pair, by which a push service knows that it is always the same one that sends. */
export interface ServerPair {
  /** As browsers want it. */
  readonly public: string;
  readonly privateKey: Jwk.PrivateKey;
}

/** Push services take no longer than a day. */
const PROOF_SECONDS = 12 * 60 * 60;

const Claims = Schema.Struct({ aud: Schema.String, exp: Schema.Int, sub: Schema.String });

/** What shows a push service who sends, by RFC 8292. `contact` is where it can reach them, as an address with https. */
export const proofFor = Effect.fn("proofFor")(function* (endpoint: string, contact: string, pair: ServerPair) {
  const now = Math.floor((yield* Clock.currentTimeMillis) / 1000);
  const claims = { aud: new URL(endpoint).origin, exp: now + PROOF_SECONDS, sub: contact };
  const token = yield* Jwt.sign(Claims, claims, pair.privateKey, { typ: "JWT" });
  return `vapid t=${Redacted.value(token)}, k=${pair.public}`;
});
