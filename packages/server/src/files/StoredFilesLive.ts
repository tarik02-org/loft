import { ask, makeAtomically, orDieAway } from "@loft/database/Store";
import type { StorageId } from "@loft/domain/Storage";
import * as ByteSource from "@loft/utils/ByteSource";
import * as Bytes from "effect/Bytes";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";

import { BlobProblem } from "@loft/plugin/server/StorageKinds";
import { Blobs } from "../blobs/Blobs.ts";
import { makeCopying } from "../blobs/copyBlobs.ts";
import { makeSealedBlobs, PART, PARTS_AT_ONCE } from "../blobs/sealedBlobs.ts";
import { makeKeys } from "../secrets/keys.ts";
import { Secrets } from "../secrets/Secrets.ts";
import { makeSealing } from "../secrets/sealing.ts";
import { StoredFileStore } from "./StoredFileStore.ts";
import type { FileRow } from "./StoredFileStore.ts";
import { StoredFileStoreLive } from "./StoredFileStoreLive.ts";
import { storedFilePlace } from "../secrets/places.ts";
import { FileTooLarge, StoredFileId, StoredFiles } from "./StoredFiles.ts";
import type { FileInParts } from "./StoredFiles.ts";

/** For how long nobody has to refer to one, and how long a part of it may take. */
const GRACE = Duration.hours(1);
/** What came of a request that broke off is taken away while nobody waits, but not for ever. */
const CLEARING_LASTS = Duration.seconds(30);
/** Another process may store or forget an equal file at the same moment. */
const TRIES = 5;

/** By a random ID: the hash of what is in it would tell whoever sees the names which known files are there. */
const nameOf = (id: StoredFileId, part: number) => `files/${id.slice(0, 2)}/${id}-${part}`;

/** Of all that may be there of it. */
const namesOf = ({ id, size }: Pick<FileRow, "id" | "size">) =>
  Array.from({ length: Math.ceil(size / PART) }, (_, part) => nameOf(id, part));

export const makeStoredFiles = Effect.fn("makeStoredFiles")(function* () {
  const files = yield* StoredFileStore;
  const atomically = yield* makeAtomically;
  const blobs = yield* Blobs;
  const { copy, remove, removeOrLeave } = yield* makeCopying();
  const digest = yield* Digest.Digest;
  const keys = yield* makeKeys();
  const random = yield* SecureRandom.SecureRandom;
  const sealedBlobs = yield* makeSealedBlobs();
  const sealing = yield* makeSealing();
  const secrets = yield* Secrets;

  const clear = (file: Pick<FileRow, "id" | "size">, storage: StorageId) => remove(namesOf(file), storage);
  const forget = Effect.fnUntraced(function* (row: FileRow) {
    yield* clear(row, row.storage);
    if (row.alsoIn !== null) {
      yield* removeOrLeave(namesOf(row), row.alsoIn);
    }
    yield* ask(files.remove(row.id));
  });

  /**
   * Takes away the bytes that a file has in another storage than its own. Nobody can move it there meanwhile: whoever is
   * about to has to copy it again. Even one on its way there, if `isAny`.
   */
  const gatherOne = Effect.fnUntraced(
    function* (id: StoredFileId, isAny: boolean, take: typeof remove = remove) {
      const row = yield* ask(files.held(id));
      if (row !== undefined && row.alsoIn !== null && (isAny || !row.isGoing)) {
        yield* take(namesOf(row), row.alsoIn);
        yield* ask(files.unmark(id));
      }
    },
    atomically,
    orDieAway,
  );
  const gather = Effect.fnUntraced(function* (storage?: StorageId) {
    const tried = yield* Effect.forEach(yield* ask(files.strewn(storage)), (id) => Effect.exit(gatherOne(id, false)));
    yield* tried.find(Exit.isFailure) ?? Effect.void;
  });

  const rowOf = Effect.fnUntraced(function* (id: StoredFileId) {
    return (
      (yield* ask(files.get(id))) ?? (yield* new BlobProblem({ reason: "Missing", detail: "It's no longer stored" }))
    );
  });

  const inParts = Effect.fnUntraced(function* ({ id, storage, key: sealed }: Pick<FileRow, "id" | "storage" | "key">) {
    const key = yield* keys.open(sealed, storedFilePlace(id));
    const store = sealedBlobs(storage, key);
    const restOf = `${id}-rest`;
    return {
      id,
      put: Effect.fnUntraced(function* (part, bytes) {
        // Before it is there, so that a server that stops now knows of it.
        yield* ask(files.grow(id, part * PART + bytes.length));
        yield* store.put(nameOf(id, part), bytes);
        return yield* digest.digest(Digest.sha256, bytes);
      }),
      seal: (rest) => sealing.seal(key, rest, restOf),
      unseal: (rest) => Effect.orDie(sealing.open(key, rest, restOf)),
      settle: Effect.fnUntraced(function* (hashes) {
        const fingerprint = yield* secrets.fingerprint(hashes);
        for (let tries = 1; tries <= TRIES; tries += 1) {
          // It may be this one, if a server stopped before anybody referred to it.
          const like = yield* ask(files.findLike(fingerprint, storage));
          if (like !== undefined || (yield* ask(files.settle(id, fingerprint)))) {
            return like ?? id;
          }
        }
        return yield* Effect.die(new Error("A file that is equal to this one comes and goes"));
      }),
      forget: Effect.gen(function* () {
        const row = yield* ask(files.get(id));
        if (row !== undefined) {
          yield* forget(row);
        }
      }),
    } satisfies FileInParts;
  });
  const begin = Effect.gen(function* () {
    const storage = yield* blobs.fresh;
    const id = StoredFileId.make(yield* random.uuidV4());
    const key = yield* keys.fresh(storedFilePlace(id));
    yield* ask(files.add({ id, storage, key }));
    return { storage, file: yield* inParts({ id, storage, key }) };
  });

  return StoredFiles.of({
    begin: Effect.map(begin, ({ file }) => file),
    goOn: (id) => Effect.flatMap(rowOf(id), inParts),
    keep: Effect.fn("StoredFiles.keep")(function* (content, most) {
      const { storage, file } = yield* begin;
      let size = 0;
      const hashes = yield* ByteSource.inParts(content, PART).pipe(
        Stream.mapEffect(
          Effect.fnUntraced(function* (bytes: Uint8Array, part: number) {
            const end = part * PART + bytes.length;
            if (end > most) {
              return yield* new FileTooLarge({ most });
            }
            size = Math.max(size, end);
            return yield* file.put(part, bytes);
          }),
          { concurrency: PARTS_AT_ONCE },
        ),
        Stream.runCollect,
        // Its row stays for the next sweep, which looks again: a part may arrive after its request was given up.
        Effect.onError(() => clear({ id: file.id, size }, storage).pipe(Effect.timeout(CLEARING_LASTS), Effect.ignore)),
      );
      const id = yield* file.settle(Bytes.concat(hashes));
      if (id !== file.id) {
        // If the store does not answer, the next sweep takes it away.
        yield* Effect.ignore(file.forget);
      }
      return { id, size };
    }),
    open: Effect.fn("StoredFiles.open")(function* (id) {
      const row = yield* rowOf(id);
      const key = yield* keys.open(row.key, storedFilePlace(id));
      const part = (number: number) => {
        const from = (storage: StorageId) => sealedBlobs(storage, key).get(nameOf(id, number));
        return from(row.storage).pipe(
          // It may have been moved since it was opened.
          Effect.catchIf(
            ({ reason }) => reason === "Missing",
            (problem) =>
              Effect.flatMap(ask(files.get(id)), (now) =>
                now === undefined || now.storage === row.storage ? Effect.fail(problem) : from(now.storage),
              ),
          ),
        );
      };
      return {
        size: row.size,
        read: (offset, length) =>
          length === 0
            ? Stream.empty
            : Stream.range(Math.floor(offset / PART), Math.floor((offset + length - 1) / PART)).pipe(
                Stream.mapEffect((number) =>
                  Effect.map(part(number), (bytes) =>
                    bytes.subarray(Math.max(0, offset - number * PART), offset + length - number * PART),
                  ),
                ),
              ),
      };
    }),
    someIn: (storage) =>
      Effect.map(ask(files.wholeIn(storage, [])), (all) => {
        const some = all.find(({ size }) => size > 0);
        return some === undefined ? undefined : nameOf(some.id, 0);
      }),
    wholeIn: (storage, but) => Effect.map(ask(files.wholeIn(storage, but)), (all) => all.map(({ id }) => id)),
    move: Effect.fn("StoredFiles.move")(function* (id, run, isSamePlace) {
      const { from, to } = run;
      const row = yield* ask(files.get(id));
      if (row === undefined || row.storage !== from) {
        return true;
      }
      if (!isSamePlace) {
        const mark = ask(files.mark(id, { from, to }));
        if (!(yield* mark)) {
          // It has a copy in a third one, which may be gone for good.
          yield* gatherOne(id, false, removeOrLeave);
          if (!(yield* mark)) {
            return false;
          }
        }
        // What came of it stays there if this fails: whoever moves it next writes over it, or `gather` takes it away.
        if (!(yield* copy(namesOf(row), run))) {
          return false;
        }
      }
      switch (yield* ask(files.moveTo(id, run, isSamePlace))) {
        case "Moved":
          yield* gatherOne(id, false);
          return true;
        case "NoMore":
          if ((yield* ask(files.get(id))) === undefined) {
            // Nobody can know of these any more.
            yield* clear(row, to);
          }
          return false;
        case "Like": {
          if (!isSamePlace) {
            yield* gatherOne(id, true);
          }
          const isJoined = yield* ask(files.join(id, to, GRACE));
          if (isJoined) {
            yield* forget({ ...row, alsoIn: null });
          }
          return isJoined;
        }
      }
    }),
    gather,
    sweep: Effect.gen(function* () {
      // From here on nobody finds them, and only then their bytes go: a server that stops in between goes on with that
      // later.
      yield* ask(files.hideUnused(GRACE));
      const gone = yield* ask(files.hidden(GRACE));
      yield* Effect.forEach(
        gone,
        (row) =>
          Effect.catchTag(forget(row), "BlobProblem", (error) =>
            Effect.logWarning("What is left of a file was not removed", { table: "stored_files", row: row.id, error }),
          ),
        { discard: true },
      );
      yield* Effect.ignore(gather(), { log: "Warn", message: "Copies of files were not removed" });
    }).pipe(Effect.withSpan("StoredFiles.sweep")),
  });
});

export const StoredFilesLive = Layer.effect(StoredFiles, makeStoredFiles()).pipe(Layer.provide(StoredFileStoreLive));
