import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

/** Hosts by the keys that they have proven to have. */
export class KnownHosts extends Context.Service<
  KnownHosts,
  {
    /**
     * What Loft calls the host with this key: one that a person trusted as an environment, one that Loft's own Git has
     * met, or a large one whose keys are public. Nothing for all others, whatever a command calls them.
     */
    readonly named: (hostKey: Uint8Array) => Effect.Effect<string | undefined>;
  }
>()("@loft/server/environments/KnownHosts") {}
