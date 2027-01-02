import { ask } from "@loft/database/Store";
import { Rejected } from "@loft/domain/error";
import { roomText } from "@loft/domain/Vitals";
import type { PluginPlace, StorageId } from "@loft/domain/Storage";
import * as Bytes from "effect/Bytes";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as SecureRandom from "effect/crypto/SecureRandom";

import { Credentials } from "../credentials/Credentials.ts";
import { CredentialUses } from "../credentials/CredentialUses.ts";
import { isTellable, secretOf } from "../credentials/value.ts";
import { PluginRegistry } from "../registry/PluginRegistry.ts";
import { DataDirectory } from "../site/DataDirectory.ts";
import { DiskRoom } from "../site/NodeDiskRoom.ts";
import { BlobProblem } from "@loft/plugin/server/StorageKinds";
import { Blobs } from "./Blobs.ts";
import type { BlobStore } from "@loft/plugin/server/StorageKinds";
import { folderStore } from "./folder.ts";
import { StorageStore } from "./StorageStore.ts";
import type { StorageRow } from "./StorageStore.ts";
import { StorageStoreLive } from "./StorageStoreLive.ts";

const GB = 1024 ** 3;
/** What archives leave free on the disk of the server: a tenth, but not more than this. */
const SPARE = 5 * GB;

const unavailable = (detail: string, cause?: unknown) =>
  new BlobProblem({ reason: { _tag: "Unavailable" }, detail, ...(cause === undefined ? {} : { cause }) });

export const makeBlobs = Effect.fn("makeBlobs")(function* () {
  const storages = yield* StorageStore;
  const fs = yield* FileSystem.FileSystem;
  const { path: dataDir } = yield* DataDirectory;
  const blobsDir = `${dataDir}/blobs`;
  const roomAt = yield* DiskRoom;
  const random = yield* SecureRandom.SecureRandom;
  const kinds = (yield* PluginRegistry).storageKinds;
  const credentials = yield* Credentials;
  const uses = yield* CredentialUses;

  const signInTo = Effect.fnUntraced(function* (name: string, { credential }: PluginPlace) {
    if (credential === null) {
      return yield* unavailable(`${name} has no credential`);
    }
    const value = yield* Effect.catchTag(credentials.read(credential), ["NotFound", "StoreUnavailable"], (error) =>
      unavailable(error.message, error),
    );
    if (!isTellable(value)) {
      return yield* unavailable(`${credential} can't be used to sign in`);
    }
    yield* uses.record(credential, { by: "archives", at: name });
    return { token: secretOf(value), username: value._tag === "Login" ? value.username : null };
  });
  const storeOf = ({ name, place }: Pick<StorageRow, "name" | "place">): Effect.Effect<BlobStore, BlobProblem> =>
    place._tag === "Folder"
      ? Effect.succeed(folderStore(fs, blobsDir))
      : Effect.flatMap(kinds.get(place.kind), ({ open }) => open(place.settings, signInTo(name, place)));
  const at = (id: StorageId): BlobStore => {
    const store = Effect.flatMap(ask(storages.get(id)), (storage) =>
      storage === undefined ? Effect.fail(unavailable("Its storage no longer exists")) : storeOf(storage),
    );
    return {
      put: (name, bytes) => Effect.flatMap(store, ({ put }) => put(name, bytes)),
      get: (name) => Effect.flatMap(store, ({ get }) => get(name)),
      list: (folder) => Effect.flatMap(store, ({ list }) => list(folder)),
      remove: (name) => Effect.flatMap(store, ({ remove }) => remove(name)),
    };
  };

  const hasRoom = Effect.fn("Blobs.hasRoom")(function* (id: StorageId, bytes: number) {
    if ((yield* ask(storages.get(id)))?.place._tag !== "Folder") {
      return;
    }
    const room = (yield* roomAt(blobsDir)) ?? (yield* roomAt(dataDir));
    if (room !== undefined && room.free - bytes < Math.min(SPARE, room.size / 10)) {
      return yield* unavailable(
        `The disk of Loft's own server has only ${roomText(room.free)} free, and archives go there. Add an S3 bucket in Settings → Storage and use it for new files, or make that disk larger`,
      );
    }
  });

  /** All that is ever done there, with a blob that nobody misses. */
  const check = Effect.fnUntraced(function* (store: BlobStore) {
    const folder = `check/${yield* random.uuidV4()}/`;
    const name = `${folder}blob`;
    const bytes = yield* random.randomBytes(32);
    yield* store.put(name, bytes);
    const isSame = Bytes.Equivalence(yield* store.get(name), bytes);
    const isListed = (yield* store.list(folder)).includes(name);
    yield* store.remove(name);
    if (!isSame || !isListed || (yield* store.list(folder)).length > 0) {
      return yield* unavailable("The storage returned different data than Loft saved");
    }
    return undefined;
  });

  const fresh = ask(storages.fresh);

  const checkInBlobs = Effect.fn("Blobs.check")(
    function* (storage: Pick<StorageRow, "name" | "place">, known?: string) {
      const store = yield* storeOf(storage);
      yield* check(store);
      if (known !== undefined) {
        yield* store
          .get(known)
          .pipe(
            Effect.catchReason(
              "BlobProblem",
              "Missing",
              (reason) => new BlobProblem({ reason, detail: "What is in this storage is not there" }),
            ),
          );
      }
    },
    Effect.catchTag("BlobProblem", ({ detail }) => new Rejected({ reason: { _tag: "Unavailable" }, detail })),
  );

  const areThere = Effect.fnUntraced(function* (ids: ReadonlyArray<StorageId>) {
    const places = yield* Effect.forEach(ids, (id) => ask(storages.get(id)));
    const there = yield* Effect.forEach(places, (one) =>
      one === undefined ? Effect.succeed(true) : kinds.isThere(one.place),
    );
    return !there.includes(false);
  });

  const isSame = Effect.fn("Blobs.isSame")(function* (one: StorageId, other: StorageId) {
    const name = `check/${yield* random.uuidV4()}/blob`;
    yield* at(one).put(name, yield* random.randomBytes(32));
    return yield* at(other)
      .get(name)
      .pipe(
        Effect.as(true),
        Effect.catchReason("BlobProblem", "Missing", () => Effect.succeed(false)),
        Effect.ensuring(Effect.ignore(at(one).remove(name))),
      );
  });

  return Blobs.of({ at, fresh, hasRoom, check: checkInBlobs, areThere, isSame });
});

export const BlobsLive = Layer.effect(Blobs, makeBlobs()).pipe(Layer.provideMerge(StorageStoreLive));
