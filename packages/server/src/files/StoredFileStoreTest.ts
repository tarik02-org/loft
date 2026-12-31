import { refusedAsSecond, refusedByOthers } from "@loft/database/testing/refused";
import type { StorageId } from "@loft/domain/Storage";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { changeIn, isGoing, isRunning } from "../blobs/StorageStoreTest.ts";
import type { FileInMemory, StoredRows } from "../blobs/StorageStoreTest.ts";
import { StoredFileStore } from "./StoredFileStore.ts";
import type { FileRow } from "./StoredFileStore.ts";
import type { StoredFileId } from "./StoredFiles.ts";

/** So many are taken at once. */
const SOME = 50;

const shown = ({ fingerprint: _fingerprint, usedAt: _usedAt, ...row }: FileInMemory): FileRow => row;
const always = () => true;
const isIn = (all: ReadonlyMap<unknown, { readonly fileId: StoredFileId | null }>, id: StoredFileId) =>
  [...all.values()].some(({ fileId }) => fileId === id);
/** Whether nobody has used one for so long. */
const isOlder = (after: Duration.Duration) =>
  Effect.map(
    Clock.currentTimeMillis,
    (now) =>
      ({ usedAt }: FileInMemory) =>
        usedAt < now - Duration.toMillis(after),
  );

/** `StoredFileStore` over rows in memory. What is done to one file at the same moment is not kept apart here. */
export const storedFileStoreTest = (rows: StoredRows) =>
  Layer.sync(StoredFileStore, () => {
    const { storages, files, attachments, uploads } = rows;
    const some = (isSo: (row: FileInMemory) => boolean) => [...files.values()].filter(isSo);
    /** The one that another file would be the second of. */
    const likeIn = (fingerprint: string | null | undefined, storage: StorageId) =>
      some((row) => typeof fingerprint === "string" && row.fingerprint === fingerprint && row.storage === storage)[0];
    const change = (id: StoredFileId, isSo: (row: FileInMemory) => boolean, to: Partial<FileInMemory>) =>
      changeIn(files, id, isSo, to);

    return {
      all: Effect.sync(() => some(always).map(shown)),
      get: (id) => Effect.sync(() => some((row) => row.id === id).map(shown)[0]),
      add: Effect.fnUntraced(function* ({ id, storage, key }) {
        if (!storages.has(storage)) {
          return yield* refusedByOthers;
        }
        if (files.has(id)) {
          return yield* refusedAsSecond;
        }
        const usedAt = yield* Clock.currentTimeMillis;
        files.set(id, { id, storage, key: Uint8Array.from(key), size: 0, alsoIn: null, fingerprint: null, usedAt });
        return undefined;
      }),
      grow: (id, size) =>
        Effect.map(Clock.currentTimeMillis, (usedAt) => {
          change(id, always, { size: Math.max(files.get(id)?.size ?? 0, size), usedAt });
        }),
      findLike: (fingerprint, storage) =>
        Effect.map(Clock.currentTimeMillis, (usedAt) => {
          const like = likeIn(fingerprint, storage);
          return like !== undefined && change(like.id, always, { usedAt }) ? like.id : undefined;
        }),
      settle: (id, fingerprint) =>
        Effect.map(Clock.currentTimeMillis, (usedAt) => {
          const row = files.get(id);
          const like = row === undefined ? undefined : likeIn(fingerprint, row.storage);
          if (like !== undefined && like.id !== id) {
            return false;
          }
          change(id, always, { fingerprint, usedAt });
          return true;
        }),
      hideUnused: (after) =>
        Effect.map(isOlder(after), (isOld) => {
          for (const { id } of some(isOld)) {
            change(id, () => !isIn(attachments, id) && !isIn(uploads, id), { fingerprint: null });
          }
        }),
      hidden: (after) =>
        Effect.map(isOlder(after), (isOld) =>
          some((row) => row.fingerprint === null && isOld(row) && !isIn(uploads, row.id)).map(shown),
        ),
      remove: (id) =>
        Effect.suspend(() => {
          if (isIn(attachments, id) || isIn(uploads, id)) {
            return refusedByOthers;
          }
          files.delete(id);
          return Effect.void;
        }),
      wholeIn: (storage, but) =>
        Effect.sync(() =>
          some((row) => row.storage === storage && row.fingerprint !== null && !but.includes(row.id))
            .slice(0, SOME)
            .map(shown),
        ),
      mark: (id, { from, to }) =>
        Effect.sync(() =>
          change(id, (row) => row.storage === from && (row.alsoIn === null || row.alsoIn === to), { alsoIn: to }),
        ),
      moveTo: (id, run, isSamePlace) =>
        Effect.map(Clock.currentTimeMillis, (now) => {
          const { from, to } = run;
          const row = files.get(id);
          const isReady =
            row?.storage === from &&
            row.fingerprint !== null &&
            (isSamePlace || row.alsoIn === to) &&
            isRunning(rows, run, now);
          if (!isReady) {
            return "NoMore";
          }
          if (likeIn(row.fingerprint, to) !== undefined) {
            return "Like";
          }
          change(id, always, { storage: to, alsoIn: isSamePlace ? null : from });
          return "Moved";
        }),
      join: (id, storage, after) =>
        Effect.gen(function* () {
          const isOld = yield* isOlder(after);
          const like = likeIn(files.get(id)?.fingerprint, storage);
          if (like === undefined) {
            return false;
          }
          // Found, one is as if it was used just now, also where it is this one.
          change(like.id, always, { usedAt: yield* Clock.currentTimeMillis });
          if (like.id === id || !change(id, isOld, { fingerprint: null })) {
            return false;
          }
          for (const [attachmentId, { fileId }] of attachments) {
            changeIn(attachments, attachmentId, () => fileId === id, { fileId: like.id });
          }
          return true;
        }),
      strewn: (storage) =>
        Effect.sync(() =>
          some(
            (row) =>
              row.alsoIn !== null &&
              (storage === undefined || row.alsoIn === storage) &&
              !isGoing(rows, row.storage, row.alsoIn),
          ).map(({ id }) => id),
        ),
      held: (id) =>
        Effect.sync(() => {
          const row = files.get(id);
          return row === undefined ? undefined : { ...shown(row), isGoing: isGoing(rows, row.storage, row.alsoIn) };
        }),
      unmark: (id) =>
        Effect.sync(() => {
          change(id, always, { alsoIn: null });
        }),
    };
  });
