import type { SshTarget } from "@loft/domain/Environment";
import type * as Effect from "effect/Effect";

import { Opening } from "../Opening.ts";

/** How something of a plugin is reached: all but what makes it an environment. A key that is no stored SSH key is left out. */
export type SshPlace = Pick<SshTarget, "host" | "user" | "port" | "credential" | "via" | "hostKey">;

/** Things that a plugin knows how to reach over SSH, by their rows. */
export interface PluginSshPlaces {
  /** Nothing where there is none any more. It does not go there. */
  readonly placeOf: (row: string) => Effect.Effect<SshPlace | undefined>;
}

/**
 * Lets a person use such a thing as an environment. That follows it: where the thing is reached another way, so is the
 * environment. What is known stays with the environment, so it goes on while the plugin is off.
 */
export class SshPlaces extends Opening<
  SshPlaces,
  PluginSshPlaces,
  {
    /** To be called as one is reached another way than before, or by another key. */
    readonly renew: Effect.Effect<void>;
    /** The names of the environments that the one of a row is. It is not to go for good before they are. */
    readonly environmentsOf: (row: string) => Effect.Effect<ReadonlyArray<string>>;
  }
>()("@loft/plugin/server/SshPlaces") {}
