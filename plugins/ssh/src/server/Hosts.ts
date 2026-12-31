import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

import type { Host, HostId, HostProblem, HostUntrusted, NewHost, SaveHost, ShownKey } from "../Host.ts";
import type { StoredHost } from "./HostStore.ts";

/** The hosts that a person looks after, and which keys of theirs are trusted. */
export class Hosts extends Context.Service<
  Hosts,
  {
    readonly list: Effect.Effect<ReadonlyArray<Host>>;
    /** It, after those that it is reached through. */
    readonly wayTo: (id: HostId) => Effect.Effect<ReadonlyArray<StoredHost>, HostProblem>;
    /** The same, if a person has trusted all of these. */
    readonly mustBeTrusted: (id: HostId) => Effect.Effect<ReadonlyArray<StoredHost>, HostProblem | HostUntrusted>;
    readonly save: (host: SaveHost, newId?: string) => Effect.Effect<Host, HostProblem>;
    readonly add: (hosts: ReadonlyArray<NewHost>) => Effect.Effect<void, HostProblem>;
    readonly rename: (id: HostId, name: string) => Effect.Effect<void>;
    readonly remove: (id: HostId) => Effect.Effect<void, HostProblem>;
    readonly untrusted: (id: HostId, isAnew: boolean) => Effect.Effect<ShownKey | null, HostProblem>;
    readonly trust: (id: HostId, key: string) => Effect.Effect<void>;
  }
>()("@loft/plugin-ssh/server/Hosts") {}
