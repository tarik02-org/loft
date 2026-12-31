import * as Bytes from "effect/Bytes";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Aead from "effect/crypto/Aead";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Base64 from "effect/encoding/Base64";

import { isOnOwnComputer, System } from "../site/ownComputer.ts";
import { KeyUnavailable, SystemKey } from "./systemKey.ts";

const Reference = Schema.fromJsonString(
  Schema.Struct({
    system: System,
    reference: Schema.NonEmptyString,
  }),
);
const decode = Schema.decodeEffect(Reference);
const encode = Schema.encodeEffect(Reference);
const size = Aead.aes256Gcm.keyLength;

/** Deployed servers keep their key as before. Only the installed service may move it into the user's keychain. */
export const masterKey = Effect.fn("masterKey")(function* (file: string) {
  const fs = yield* FileSystem.FileSystem;
  const local = yield* isOnOwnComputer;
  const store = yield* SystemKey;
  const existing = (yield* fs.exists(file)) ? yield* fs.readFile(file) : undefined;
  const recover = (reference: string) =>
    store.recover(reference).pipe(
      Effect.flatMap((text) => Effect.fromResult(Base64.decode(text))),
      Effect.filterOrFail(
        (raw) => raw.length === size,
        () => new KeyUnavailable(),
      ),
      Effect.catchTag("EncodingError", () => new KeyUnavailable()),
    );
  if (existing !== undefined && existing.length !== size) {
    const { system, reference } = yield* decode(new TextDecoder().decode(existing)).pipe(
      Effect.catchTag("SchemaError", () => new KeyUnavailable()),
    );
    if (!local || system !== store.system) {
      return yield* new KeyUnavailable();
    }
    return { raw: yield* recover(reference), stored: existing };
  }

  const random = yield* SecureRandom.SecureRandom;
  const raw = existing ?? (yield* random.randomBytes(size));
  const write = (bytes: Uint8Array, name = file) => fs.writeFile(name, bytes, { mode: 0o600, flag: "wx" });
  if (local) {
    const saving = store.protect(Base64.encode(raw));
    const saved = yield* store.system === "linux" ? Effect.option(saving) : Effect.asSome(saving);
    if (Option.isSome(saved)) {
      const reference = saved.value;
      if (!Bytes.Equivalence(yield* recover(reference), raw)) {
        return yield* new KeyUnavailable();
      }
      const stored = new TextEncoder().encode(
        yield* encode({ system: store.system, reference }).pipe(
          Effect.catchTag("SchemaError", () => new KeyUnavailable()),
        ),
      );
      if (existing === undefined) {
        yield* write(stored);
      } else {
        // A crash before the rename leaves the original working key in place.
        const next = `${file}.${yield* random.uuidV4()}`;
        yield* write(stored, next);
        yield* fs.rename(next, file);
      }
      return { raw, stored };
    }
    yield* Effect.logWarning(
      "Secret Service is unavailable. Loft keeps its key in secrets.key until secret-tool and an unlocked keyring are available at startup.",
    );
  }
  if (existing === undefined) {
    yield* write(raw);
  }
  return { raw, stored: raw };
});
