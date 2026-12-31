import { refusedAsSecond, refusedByOthers } from "@loft/database/testing/refused";
import type { AttachmentId } from "@loft/domain/Attachment";
import * as Bytes from "effect/Bytes";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { changeIn, newAttachment } from "../blobs/StorageStoreTest.ts";
import type { StoredRows } from "../blobs/StorageStoreTest.ts";
import { UploadStore } from "./UploadStore.ts";
import type { UploadRow } from "./UploadStore.ts";

const shown = ({ usedAt: _usedAt, ...row }: UploadRow & { readonly usedAt: number }): UploadRow => row;

/** Writes to one that is as far as whoever writes has seen it. */
const goOn = (
  uploads: StoredRows["uploads"],
  id: AttachmentId,
  from: number,
  to: (row: UploadRow) => Partial<UploadRow>,
) =>
  Effect.map(Clock.currentTimeMillis, (usedAt) => {
    const row = uploads.get(id);
    return row !== undefined && changeIn(uploads, id, ({ at }) => at === from, { ...to(row), usedAt });
  });

/** `UploadStore` over rows in memory. */
export const uploadStoreTest = ({ uploads, files, attachments }: StoredRows) =>
  Layer.sync(UploadStore, () => {
    return {
      all: Effect.sync(() => [...uploads.values()].map(shown)),
      get: (id) =>
        Effect.sync(() => {
          const row = uploads.get(id);
          return row === undefined ? undefined : shown(row);
        }),
      add: Effect.fnUntraced(function* ({ id, name, size, fileId }) {
        if (!files.has(fileId)) {
          return yield* refusedByOthers;
        }
        if (uploads.has(id)) {
          return yield* refusedAsSecond;
        }
        const usedAt = yield* Clock.currentTimeMillis;
        uploads.set(id, { id, name, size, fileId, at: 0, hashes: new Uint8Array(), rest: null, usedAt });
        return undefined;
      }),
      advance: (id, { from, at, hash }) =>
        goOn(uploads, id, from, ({ hashes }) => ({ at, hashes: Bytes.concat([hashes, hash]), rest: null })),
      hold: (id, { from, at, rest }) => goOn(uploads, id, from, () => ({ at, rest: Uint8Array.from(rest) })),
      finish: (id, { from, fileId, mimeType }) =>
        Effect.map(Clock.currentTimeMillis, (createdAt) => {
          const row = uploads.get(id);
          if (row?.at !== from) {
            return false;
          }
          uploads.delete(id);
          const { name, size } = row;
          attachments.set(id, { ...newAttachment({ id, name, fileId }), size, mimeType, createdAt });
          return true;
        }),
      remove: (id) =>
        Effect.sync(() => {
          uploads.delete(id);
        }),
      removeLeft: (after) =>
        Effect.map(Clock.currentTimeMillis, (now) => {
          for (const { id, usedAt } of uploads.values()) {
            if (usedAt < now - Duration.toMillis(after)) {
              uploads.delete(id);
            }
          }
        }),
    };
  });
