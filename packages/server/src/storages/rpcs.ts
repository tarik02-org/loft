import { once } from "@loft/database/once";
import { StorageRpcs } from "@loft/domain/StorageRpcs";
import * as Effect from "effect/Effect";

import { Storages } from "./Storages.ts";

export const storageRpcs = StorageRpcs.toLayer(
  Effect.map(Storages, (storages) =>
    StorageRpcs.of({
      "storages.list": () => storages.list,
      "storages.add": ({ name, place, newId }) =>
        once(
          newId,
          (id) => Effect.map(storages.list, (all) => all.find((one) => one.id === id)?.id),
          storages.add(name, place, newId),
        ),
      "storages.change": ({ storageId, ...to }) => storages.change(storageId, to),
      "storages.use": ({ storageId }) => storages.use(storageId),
      "storages.move": ({ storageId, to }) => storages.move(storageId, to),
      "storages.stop": ({ storageId }) => storages.stop(storageId),
      "storages.remove": ({ storageId }) => storages.remove(storageId),
    }),
  ),
);
