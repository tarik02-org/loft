import * as Effect from "effect/Effect";

import { BitwardenRpcs } from "../BitwardenRpcs.ts";
import { VaultPlaces } from "./places.ts";
import { Vaults } from "./Vaults.ts";

/** What the app is answered. */
export const handlers = BitwardenRpcs.toLayer(
  Effect.gen(function* () {
    const vaults = yield* Vaults;
    const { fit } = yield* VaultPlaces;
    return BitwardenRpcs.of({
      vaults: () => vaults.list,
      statuses: () => vaults.statuses,
      add: (wanted) => Effect.tap(vaults.add(wanted), fit),
      parts: ({ id }) => vaults.parts(id),
      change: (wanted) => vaults.change(wanted),
      unlock: ({ id, password, lasting }) => vaults.unlock(id, password, lasting),
      lock: ({ id }) => vaults.lock(id),
      sync: ({ id }) => vaults.sync(id),
      remove: ({ id }) => Effect.andThen(vaults.remove(id), fit),
    });
  }),
);
