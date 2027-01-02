import type { Rejected } from "@loft/domain/error";
import type { StorageId } from "@loft/domain/Storage";
import type { BlobProblem, BlobStore } from "@loft/plugin/server/StorageKinds";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

import type { StorageRow } from "./StorageStore.ts";

/** Stores for what is too large for the database. It sees only what is encrypted already. */
export class Blobs extends Context.Service<
  Blobs,
  {
    /** The storage that new ones go to. */
    readonly fresh: Effect.Effect<StorageId>;
    /** It is reached as the storage says at each moment. */
    readonly at: (id: StorageId) => BlobStore;
    /**
     * Fails if an archive of so many bytes would take what the server itself needs of its disk, where files are sent to
     * and its database may be.
     */
    readonly hasRoom: (id: StorageId, bytes: number) => Effect.Effect<void, BlobProblem>;
    /** Does all that is ever done in a place, before it is taken. If a name is given, that has to be there already. */
    readonly check: (storage: Pick<StorageRow, "name" | "place">, known?: string) => Effect.Effect<void, Rejected>;
    /** Whether the plugins run that open these, if any do. */
    readonly areThere: (ids: ReadonlyArray<StorageId>) => Effect.Effect<boolean>;
    /** Whether two storages are the same place, by whatever ways they lead there. */
    readonly isSame: (one: StorageId, other: StorageId) => Effect.Effect<boolean, BlobProblem>;
  }
>()("@loft/server/blobs/Blobs") {}
