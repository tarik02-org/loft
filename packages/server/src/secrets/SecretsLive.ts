import * as Bytes from "effect/Bytes";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Aead from "effect/crypto/Aead";
import * as Kdf from "effect/crypto/Kdf";
import * as Mac from "effect/crypto/Mac";
import * as Hex from "effect/encoding/Hex";

import { DataDirectory } from "../site/DataDirectory.ts";
import { masterKey } from "./masterKey.ts";
import { makeSealing } from "./sealing.ts";
import { SealBroken, Secrets } from "./Secrets.ts";

export const makeSecrets = Effect.fn("makeSecrets")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const sealing = yield* makeSealing();
  const file = `${(yield* DataDirectory).path}/secrets.key`;
  const { raw, stored } = yield* masterKey(file);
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

  const fileInSecrets = Effect.gen(function* () {
    const now = yield* fs.readFile(file);
    const { mtime } = yield* fs.stat(file);
    const isSame = Bytes.Equivalence(now, stored);
    return {
      path,
      file: isSame ? ("same" as const) : ("another" as const),
      writtenAt: Option.getOrNull(Option.map(mtime, (at) => at.getTime())),
    };
  }).pipe(Effect.orElseSucceed(() => ({ path, file: "missing" as const, writtenAt: null })));

  const seal: Secrets["Service"]["seal"] = Effect.fnUntraced(function* (secret, place) {
    return yield* sealing.seal(key, new TextEncoder().encode(Redacted.value(secret)), place);
  });

  const open = Effect.fnUntraced(function* (sealed: Uint8Array, place: string) {
    return yield* sealing.open(key, sealed, place).pipe(
      Effect.map((bytes) => Redacted.make(new TextDecoder().decode(bytes))),
      // Why is not told, on purpose: it would help whoever tries to forge one.
      Effect.catchTag("CryptoError", () => new SealBroken()),
    );
  });

  const fingerprint = Effect.fnUntraced(function* (bytes: Uint8Array) {
    return yield* Effect.orDie(Effect.map(mac.sign(marking, bytes), Hex.encode));
  });

  return Secrets.of({ file: fileInSecrets, seal, open, fingerprint });
});

export const SecretsLive = Layer.effect(Secrets, makeSecrets());
