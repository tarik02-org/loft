import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

/** What a person has set for the addresses that `client/Addresses` offers. */
export class Addresses extends Context.Service<
  Addresses,
  {
    /** By its name there: as it is now, so ask each time. Nothing if the usual one holds. */
    readonly get: (name: string) => Effect.Effect<string | undefined>;
  }
>()("@loft/plugin/server/Addresses") {}
