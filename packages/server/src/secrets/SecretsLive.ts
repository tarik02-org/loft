import * as Bytes from "effect/Bytes";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Aead from "effect/crypto/Aead";
import * as Kdf from "effect/crypto/Kdf";
import * as Mac from "effect/crypto/Mac";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Hex from "effect/encoding/Hex";

import { DataDirectory } from "../site/DataDirectory.ts";
import { makeSealing } from "./sealing.ts";
import { SealBroken, Secrets } from "./Secrets.ts";

export const makeSecrets = Effect.fn("makeSecrets")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const random = yield* SecureRandom.SecureRandom;
  const sealing = yield* makeSealing();
  const file = `${(yield* DataDirectory).path}/secrets.key`;
  if (!(yield* fs.exists(file))) {
    const fresh = yield* random.randomBytes(Aead.aes256Gcm.keyLength);
    yield* fs.writeFile(file, fresh, { mode: 0o600, flag: "wx" });
  }
  const raw = yield* fs.readFile(file);
  const key = yield* Aead.key(Aead.aes256Gcm, raw);
  const path = yield* fs.realPath(file);
  const mac = yield* Mac.Mac;
  const marking = yield* Mac.key(
    Mac.hmacSha256,
    yield* (yield* Kdf.Kdf).derive(Kdf.hkdfSha256, raw, {
      salt: new Uint8Array(),
      info: new TextEncoder().encode("loft fingerprints"),
      length: 32,
    }),
  );
  return Secrets.of({
    file: Effect.gen(function* () {
      const now = yield* fs.readFile(file);
      const { mtime } = yield* fs.stat(file);
      const isSame = Bytes.Equivalence(now, raw);
      return {
        path,
        file: isSame ? ("same" as const) : ("another" as const),
        writtenAt: Option.getOrNull(Option.map(mtime, (at) => at.getTime())),
      };
    }).pipe(Effect.orElseSucceed(() => ({ path, file: "missing" as const, writtenAt: null }))),
    seal: (secret, place) => sealing.seal(key, new TextEncoder().encode(Redacted.value(secret)), place),
    open: (sealed, place) =>
      sealing.open(key, sealed, place).pipe(
        Effect.map((bytes) => Redacted.make(new TextDecoder().decode(bytes))),
        // Why is not told, on purpose: it would help whoever tries to forge one.
        Effect.catchTag("CryptoError", () => new SealBroken()),
      ),
    fingerprint: (bytes) => Effect.orDie(Effect.map(mac.sign(marking, bytes), Hex.encode)),
  });
});

export const SecretsLive = Layer.effect(Secrets, makeSecrets());
