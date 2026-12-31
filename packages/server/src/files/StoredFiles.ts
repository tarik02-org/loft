import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as Stream from "effect/Stream";

import type { StorageId } from "@loft/domain/Storage";
import type * as ByteSource from "@loft/utils/ByteSource";

import type { BlobProblem } from "@loft/plugin/server/StorageKinds";
import type { MoveRun } from "../blobs/StorageStore.ts";

export const StoredFileId = Schema.String.pipe(Schema.brand("StoredFileId"));
export type StoredFileId = typeof StoredFileId.Type;

export class FileTooLarge extends Schema.TaggedError<FileTooLarge>()("FileTooLarge", { most: Schema.Int }) {
  override get message(): string {
    return `It's larger than ${Math.floor(this.most / 1024 / 1024)} MB`;
  }
}

/** One that is stored part by part, maybe by one server after another. */
export interface FileInParts {
  readonly id: StoredFileId;
  /** Stores a part, and answers with its hash. One that is there already may come once more. */
  readonly put: (part: number, bytes: Uint8Array) => Effect.Effect<Uint8Array, BlobProblem>;
  /** Encrypts what is less than a part yet, to be kept somewhere else. */
  readonly seal: (rest: Uint8Array) => Effect.Effect<Uint8Array>;
  readonly unseal: (rest: Uint8Array) => Effect.Effect<Uint8Array>;
  /** All parts are there, with these hashes: answers with the file to refer to, which is another one if that is equal. */
  readonly settle: (hashes: Uint8Array) => Effect.Effect<StoredFileId>;
  /** Nobody wants it any more. */
  readonly forget: Effect.Effect<void, BlobProblem>;
}

/**
 * Bytes of files, among the blobs. Equal ones are stored once. Whoever keeps one refers to it by its ID; what nobody
 * refers to is forgotten.
 */
export class StoredFiles extends Context.Service<
  StoredFiles,
  {
    /** Stores bytes as they come. Whoever refers to them has an hour to do so. Nothing stays of what breaks off. */
    readonly keep: <E, R>(
      content: Stream.Stream<Uint8Array, E, R>,
      most: number,
    ) => Effect.Effect<{ readonly id: StoredFileId; readonly size: number }, E | FileTooLarge | BlobProblem, R>;
    readonly begin: Effect.Effect<FileInParts>;
    readonly goOn: (id: StoredFileId) => Effect.Effect<FileInParts, BlobProblem>;
    readonly open: (id: StoredFileId) => Effect.Effect<ByteSource.ByteSource<BlobProblem>, BlobProblem>;
    /**
     * Takes away what is left of files in storages that they are not in, and not on their way to: in one storage, or in
     * all. It tries all, and fails with what the first had.
     */
    readonly gather: (storage?: StorageId) => Effect.Effect<void, BlobProblem>;
    /** Forgets what nobody refers to, and what is left of files that were never whole. */
    readonly sweep: Effect.Effect<void>;
    /** The name of a blob that has to be there; nothing if no file is. */
    readonly someIn: (storage: StorageId) => Effect.Effect<string | undefined>;
    /** Some that are whole there, but for these. */
    readonly wholeIn: (
      storage: StorageId,
      but: ReadonlyArray<StoredFileId>,
    ) => Effect.Effect<ReadonlyArray<StoredFileId>>;
    /**
     * Brings one to another storage, and answers whether it is not in this one any more. It can be read all the time. If
     * both storages are the same place, nothing has to be copied.
     */
    readonly move: (id: StoredFileId, run: MoveRun, isSamePlace: boolean) => Effect.Effect<boolean, BlobProblem>;
  }
>()("@loft/server/files/StoredFiles") {}
