import type { CredentialMissing } from "@loft/plugin/server/Keychain";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

import type { HostProblem } from "../Host.ts";
import type { StoredHost } from "./HostStore.ts";

export interface Way {
  readonly folder: string;
  /** As `ssh` knows the last one. */
  readonly name: string;
}

/** What `ssh` needs to get to a host, in folders that only this server's user can read. */
export class Ways extends Context.Service<
  Ways,
  {
    /**
     * Writes it down for these, each reached through the one before. `isLasting`: the folder stays after the sign-in, and
     * is for whoever asked for it to remove. `begins`: the folder that a shell begins in.
     */
    readonly prepare: (
      id: string,
      hops: ReadonlyArray<StoredHost>,
      options: { readonly isLasting: boolean; readonly begins?: string | undefined },
    ) => Effect.Effect<Way, CredentialMissing | HostProblem>;
    /** The keys that a person has said yes to on this way, by the names of the hosts, once all have let Loft in. */
    readonly agreed: (
      id: string,
      names: ReadonlyArray<string>,
    ) => Effect.Effect<ReadonlyMap<string, string> | undefined>;
    /** Forgets it, where nobody was let in or it lasts. */
    readonly forget: (id: string) => Effect.Effect<void>;
  }
>()("@loft/plugin-ssh/server/Ways") {}
