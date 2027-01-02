import type { Model } from "@loft/domain/Model";
import { PROVIDERS } from "@loft/domain/TurnedOff";
import * as Effect from "effect/Effect";

import { TurnedOff } from "../equipment/TurnedOff.ts";
import { Providers } from "./Providers.ts";

/** What a person has said of whole providers, which goes with each of their models: that one is off, or for which zones. */
export const makeWhereOffered = Effect.fn("makeWhereOffered")(() =>
  Effect.map(Effect.all([Providers, TurnedOff]), ([providers, turnedOff]) =>
    // In one trip.
    Effect.map(Effect.all([turnedOff.list, providers.zones], { concurrency: 2 }), ([turned, zonesOf]) => {
      const off = new Set(turned.flatMap(({ page, row }) => (page === PROVIDERS ? [row] : [])));
      return (provider: string): Pick<Model, "isOff" | "zones"> => {
        const zones = zonesOf.get(provider);
        return { ...(off.has(provider) ? { isOff: true } : {}), ...(zones === undefined ? {} : { zones }) };
      };
    }),
  ),
);
