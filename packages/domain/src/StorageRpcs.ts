import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";

import { NotFound, Rejected } from "./error.ts";
import { made } from "./newId.ts";
import { PluginPlace, Storage, StorageId } from "./Storage.ts";

const one = { payload: { storageId: StorageId }, error: Schema.Union([NotFound, Rejected]) };

/** Where files of conversations and archives of environments are. */
export class StorageRpcs extends RpcGroup.make(
  Rpc.make("list", { success: Schema.Array(Storage) }),
  /** Tried before it is taken. */
  Rpc.make("add", {
    payload: { ...made, name: Schema.NonEmptyString, place: PluginPlace },
    success: StorageId,
    error: Rejected,
  }),
  /** How it is reached. What is in it has to be found that way. */
  Rpc.make("change", {
    payload: {
      storageId: StorageId,
      name: Schema.NonEmptyString,
      settings: PluginPlace.fields.settings,
      credential: PluginPlace.fields.credential,
    },
    error: one.error,
  }),
  /** Has new files go there. What there is stays where it is. */
  Rpc.make("use", one),
  /** Moves all that is in it to another one, where new files go from then on if they went here. Also once more. */
  Rpc.make("move", { ...one, payload: { ...one.payload, to: StorageId } }),
  /** Leaves both as they are. */
  Rpc.make("stop", one),
  /** Only an empty one, and never the folder of the server. */
  Rpc.make("remove", one),
).prefix("storages.") {}
