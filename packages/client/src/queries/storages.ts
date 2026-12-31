import { orAway } from "@loft/plugin/client/ask";
import * as Effect from "effect/Effect";
import type { StorageId } from "@loft/domain/Storage";
import { ask } from "@loft/plugin/host/ask";
import { useQuery } from "@tanstack/react-query";

import { KEYS } from "#/connection/keys.ts";
import { loft } from "#/connection/rpc.ts";
import { useChange } from "#/queries/change.ts";
import { toldBy } from "#/queries/followChanges.ts";

const reads = [KEYS.storages, KEYS.secrets];

/** Where files and archives of environments are. */
export const useStorages = () => useQuery({ ...toldBy(KEYS.storages), queryFn: () => ask(loft["storages.list"]()) });

/** As they are at this moment, for who is about to do something to them. */
export const storagesNow = Effect.suspend(() => orAway(loft["storages.list"]()));

export const useAddStorage = () =>
  useChange((storage: Parameters<(typeof loft)["storages.add"]>[0]) => loft["storages.add"](storage), { reads });
export const useChangeStorage = () =>
  useChange((to: Parameters<(typeof loft)["storages.change"]>[0]) => loft["storages.change"](to), { reads });
export const useUseStorage = () => useChange((storageId: StorageId) => loft["storages.use"]({ storageId }), { reads });
export const useMoveStorage = () =>
  useChange((way: { readonly storageId: StorageId; readonly to: StorageId }) => loft["storages.move"](way), {
    reads,
  });
export const useStopMoving = () => useChange((storageId: StorageId) => loft["storages.stop"]({ storageId }), { reads });
export const useRemoveStorage = () =>
  useChange((storageId: StorageId) => loft["storages.remove"]({ storageId }), { reads });
