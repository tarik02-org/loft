import type { PluginPlace, StorageId } from "@loft/domain/Storage";
import * as Effect from "effect/Effect";

import { Storages } from "../../../src/storages/Storages.ts";

/** One storage as it is now. */
export const storage = Effect.fnUntraced(function* (id: StorageId) {
  const found = (yield* (yield* Storages).list).find((one) => one.id === id);
  return found ?? (yield* Effect.die(new Error(`There is no storage ${id}`)));
});
/** The folder of the server. */
export const folder = Effect.gen(function* () {
  const all = yield* (yield* Storages).list;
  return all.find(({ place }) => place._tag === "Folder")?.id ?? (yield* Effect.die(new Error("There is no folder")));
});
/** Has new files go to such a place, until the scope closes. */
export const keepIn = Effect.fnUntraced(function* (place: PluginPlace) {
  const storages = yield* Storages;
  const id = yield* storages.add("bucket", place);
  const before = yield* folder;
  yield* Effect.acquireRelease(storages.use(id), () => Effect.orDie(storages.use(before)));
  return id;
});
