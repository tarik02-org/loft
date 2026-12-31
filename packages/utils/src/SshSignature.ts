import * as Bytes from "effect/Bytes";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Digest from "effect/crypto/Digest";
import * as Signature from "effect/crypto/Signature";
import * as Base64 from "effect/encoding/Base64";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

// Signatures of files as `ssh-keygen -Y sign` makes them (PROTOCOL.sshsig of OpenSSH), with keys of Ed25519 alone. All but
// the key and the signature itself is known before, so nothing is parsed: these two are taken from their places, and what
// `ssh-keygen` would have written with them has to be what is there.

const KIND = "ssh-ed25519";
const MARK = "SSHSIG";
const HASH = "sha512";
const [KEY_SIZE, SIGNATURE_SIZE] = [32, 64];
/** Behind the mark, the version, and the length and the kind of the key. */
const KEY_AT = MARK.length + 4 + 4 + 4 + KIND.length + 4;
const ARMOR = /^-----BEGIN SSH SIGNATURE-----\r?\n([A-Za-z0-9+/=\r\n]+)-----END SSH SIGNATURE-----\s*$/;

const bytesOf = (text: string) => new TextEncoder().encode(text);
/** As SSH writes a text or bytes: their length goes first. */
const field = (content: string | Uint8Array) => {
  const bytes = typeof content === "string" ? bytesOf(content) : content;
  const length = new Uint8Array(4);
  new DataView(length.buffer).setUint32(0, bytes.length);
  return Bytes.concat([length, bytes]);
};
const keyed = (bytes: Uint8Array) => Bytes.concat([field(KIND), field(bytes)]);

/**
 * The public key that has signed this for that purpose, as `ssh-ed25519 AAAA…`; nothing if none has. Whether that key is
 * one to go by is for the caller to say.
 */
export const signer = Effect.fn("SshSignature.signer")(function* (
  signed: Uint8Array,
  signature: string,
  namespace: string,
) {
  const said = Result.getOrUndefined(Base64.decode((ARMOR.exec(signature)?.[1] ?? "").replaceAll(/[\r\n]/g, "")));
  if (said === undefined) {
    return undefined;
  }
  const purpose = Bytes.concat([field(namespace), field(""), field(HASH)]);
  const key = said.slice(KEY_AT, KEY_AT + KEY_SIZE);
  const own = said.slice(-SIGNATURE_SIZE);
  const whole = Bytes.concat([
    bytesOf(MARK),
    new Uint8Array([0, 0, 0, 1]),
    field(keyed(key)),
    purpose,
    field(keyed(own)),
  ]);
  if (!Bytes.Equivalence(whole, said)) {
    return undefined;
  }
  const digest = yield* Digest.Digest;
  const { verify } = yield* Signature.Signature;
  const isGood = yield* Effect.gen(function* () {
    const hash = yield* digest.digest(Digest.sha512, signed);
    const publicKey = yield* Signature.publicKey(Signature.ed25519, key);
    return yield* verify(publicKey, own, Bytes.concat([bytesOf(MARK), purpose, field(hash)]));
  }).pipe(Effect.catchTag("CryptoError", () => Effect.succeed(false)));
  return isGood ? `${KIND} ${Base64.encode(keyed(key))}` : undefined;
});

/** What people compare, as `ssh-keygen -l` shows it: `SHA256:…`. */
export const fingerprint = Effect.fn("SshSignature.fingerprint")(function* (publicKey: string) {
  const digest = yield* Digest.Digest;
  const key = yield* Effect.fromResult(Base64.decode(publicKey.split(" ")[1] ?? ""));
  return `SHA256:${Base64.encode(yield* digest.digest(Digest.sha256, key)).replace(/=+$/, "")}`;
}, Effect.orDie);

export class NotSigned extends Schema.TaggedError<NotSigned>()("NotSigned", { detail: Schema.String }) {
  override get message(): string {
    return `Nothing was signed: ${this.detail}`;
  }
}

/** Signs with the key in a file. With a public one, the SSH agent has to have the other half. */
export const sign = Effect.fn("SshSignature.sign")(
  function* (bytes: Uint8Array, { key, namespace }: { readonly key: string; readonly namespace: string }) {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const running = yield* spawner.spawn(
      ChildProcess.make("ssh-keygen", ["-Y", "sign", "-f", key, "-n", namespace], {
        extendEnv: true,
        stdin: Stream.make(bytes),
      }),
    );
    const [signature, said, exitCode] = yield* Effect.all(
      [
        Stream.mkString(Stream.decodeText(running.stdout)),
        Stream.mkString(Stream.decodeText(running.stderr)),
        running.exitCode,
      ],
      { concurrency: "unbounded" },
    );
    if (exitCode !== 0) {
      return yield* new NotSigned({ detail: said.trim() });
    }
    // Loft reads only one kind, and it is better known here than at who gets it.
    const by = yield* signer(bytes, signature, namespace);
    return by === undefined ? yield* new NotSigned({ detail: "The key has to be one of Ed25519" }) : { signature, by };
  },
  Effect.scoped,
  Effect.catchTag("PlatformError", ({ message }) => Effect.fail(new NotSigned({ detail: message }))),
);
