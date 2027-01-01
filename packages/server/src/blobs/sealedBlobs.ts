import type { StorageId } from "@loft/domain/Storage";
import * as Effect from "effect/Effect";
import type * as Aead from "effect/crypto/Aead";

import { makeSealing } from "../secrets/sealing.ts";
import { BlobProblem } from "@loft/plugin/server/StorageKinds";
import { Blobs } from "./Blobs.ts";
import type { BlobStore } from "@loft/plugin/server/StorageKinds";

/**
 * What is stored is cut into parts of this size, each a blob of its own. So neither the server nor the store ever has to
 * take all of something at once, and a piece of it is found without reading what comes before.
 */
export const PART = 8 * 1024 * 1024;
/** Of one thing that is stored or read. Each is in memory twice, plain and encrypted. */
export const PARTS_AT_ONCE = 3;

export type SealedStore = Pick<BlobStore, "put" | "get">;

/** Blobs that are encrypted before they leave, each for its own name: under another one it does not open. */
export const makeSealedBlobs = Effect.fn("makeSealedBlobs")(function* () {
  const blobs = yield* Blobs;
  const sealing = yield* makeSealing();
  return (storage: StorageId, key: Aead.Key): SealedStore => {
    const store = blobs.at(storage);
    return {
      put: (name, bytes) => Effect.flatMap(sealing.seal(key, bytes, name), (sealed) => store.put(name, sealed)),
      get: (name) =>
        Effect.flatMap(store.get(name), (sealed) =>
          Effect.catchTag(
            sealing.open(key, sealed, name),
            "CryptoError",
            () => new BlobProblem({ reason: { _tag: "Damaged" }, detail: "a part of it was changed" }),
          ),
        ),
    };
  };
});
