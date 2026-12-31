import type { StorageKindId, StoragePlace } from "@loft/domain/Storage";
import type { BlobProblem, StorageKind } from "@loft/plugin/server/StorageKinds";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";

/** What opens storages other than the folder of the server, as far as it is there now. Plugins bring it. */
export class StorageKinds extends Context.Service<
  StorageKinds,
  {
    /** Until the scope closes. A later one with the same ID takes the place of an earlier. */
    readonly register: (kind: StorageKind) => Effect.Effect<void, never, Scope.Scope>;
    readonly get: (id: StorageKindId) => Effect.Effect<StorageKind, BlobProblem>;
    /** Whether what is in such a place can be reached now, as far as that is up to plugins. */
    readonly isThere: (place: StoragePlace) => Effect.Effect<boolean>;
  }
>()("@loft/server/blobs/StorageKinds") {}
