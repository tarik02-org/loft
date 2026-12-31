import type { Stored } from "@loft/database/Store";
import { StorageId } from "@loft/domain/Storage";
import * as Context from "effect/Context";
import type * as Duration from "effect/Duration";
import * as Schema from "effect/Schema";

import type { MoveRun } from "../blobs/StorageStore.ts";
import { StoredFileId } from "./StoredFiles.ts";

/** Where the bytes of a file are, and what they are encrypted with. */
export const FileRow = Schema.Struct({
  id: StoredFileId,
  storage: StorageId,
  /** Where some of its bytes may be too, which are to go. */
  alsoIn: Schema.NullOr(StorageId),
  /** Sealed. */
  key: Schema.Uint8Array,
  /** How much may be there, also of one that is not whole. */
  size: Schema.Finite,
});
export type FileRow = typeof FileRow.Type;

/**
 * The table `stored_files`. A file has a fingerprint while others may find it as the like of theirs: not before it is
 * whole, and not once it is to go.
 */
export class StoredFileStore extends Context.Service<
  StoredFileStore,
  {
    readonly all: Stored<ReadonlyArray<FileRow>>;
    readonly get: (id: StoredFileId) => Stored<FileRow | undefined>;
    /** One that is not whole yet. */
    readonly add: (file: Omit<FileRow, "size" | "alsoIn">) => Stored<void>;
    /** So much of it may be there from now on. */
    readonly grow: (id: StoredFileId, size: number) => Stored<void>;
    /** The one with this fingerprint in a storage, which is not swept away for a while from now on. */
    readonly findLike: (fingerprint: string, storage: StorageId) => Stored<StoredFileId | undefined>;
    /** It is whole. Answers with `false` if there is one with this fingerprint in its storage. */
    readonly settle: (id: StoredFileId, fingerprint: string) => Stored<boolean>;
    /** Nobody finds those any more that nobody has referred to for so long. */
    readonly hideUnused: (after: Duration.Duration) => Stored<void>;
    /** Those that nobody finds, and that nobody has written to for so long. Without broken ones: their bytes stay. */
    readonly hidden: (after: Duration.Duration) => Stored<ReadonlyArray<FileRow>>;
    readonly remove: (id: StoredFileId) => Stored<void>;
    /** Some that are whole there, but for these. */
    readonly wholeIn: (storage: StorageId, but: ReadonlyArray<StoredFileId>) => Stored<ReadonlyArray<FileRow>>;
    /**
     * Notes that bytes of it are about to be in another storage too, before any is. `false` if it is not in this one any
     * more, or has some in a third one.
     */
    readonly mark: (id: StoredFileId, way: { readonly from: StorageId; readonly to: StorageId }) => Stored<boolean>;
    /**
     * It is in the other storage from now on, and the one before still has bytes of it, unless both are the same place.
     * `NoMore` if the run is over, it is not whole, or somebody has taken the mark away: what is there then may not be all
     * of it. `Like` if there is an equal one.
     */
    readonly moveTo: (id: StoredFileId, run: MoveRun, isSamePlace: boolean) => Stored<"Moved" | "NoMore" | "Like">;
    /**
     * Has all who refer to one refer to its like in a storage, and nobody finds it any more. `false` if there is none, or
     * while somebody may have found it who does not refer to it yet.
     */
    readonly join: (id: StoredFileId, storage: StorageId, after: Duration.Duration) => Stored<boolean>;
    /** Those with bytes in another storage too, or in this one, that are not on their way there. */
    readonly strewn: (storage?: StorageId) => Stored<ReadonlyArray<StoredFileId>>;
    /** Keeps it as it is until the transaction ends, and says whether it is on its way to where it has bytes too. */
    readonly held: (id: StoredFileId) => Stored<(FileRow & { readonly isGoing: boolean }) | undefined>;
    /** It has bytes only where it is. */
    readonly unmark: (id: StoredFileId) => Stored<void>;
  }
>()("@loft/server/files/StoredFileStore") {}
