import type { NotFound, Rejected } from "@loft/domain/error";
import type { PluginPlace, Storage, StorageId } from "@loft/domain/Storage";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

type Changed = Effect.Effect<void, NotFound | Rejected>;

/** Where files of conversations and archives of environments are, and what brings them from one to another. */
export class Storages extends Context.Service<
  Storages,
  {
    readonly list: Effect.Effect<ReadonlyArray<Storage>>;
    /** Tries it first. */
    readonly add: (name: string, place: PluginPlace, newId?: string) => Effect.Effect<StorageId, Rejected>;
    /** Tries it first, and that what is in it is found. */
    readonly change: (
      id: StorageId,
      to: Pick<PluginPlace, "settings" | "credential"> & { readonly name: string },
    ) => Changed;
    /** Has new files go there. */
    readonly use: (id: StorageId) => Changed;
    /** Begins to move all that is in it to another one, or goes on with that. */
    readonly move: (id: StorageId, to: StorageId) => Changed;
    readonly stop: (id: StorageId) => Changed;
    readonly remove: (id: StorageId) => Changed;
  }
>()("@loft/server/storages/Storages") {}
