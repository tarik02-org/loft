import type { Client } from "ssh2";
import type * as Effect from "effect/Effect";
import * as Context from "effect/Context";
import type * as Scope from "effect/Scope";

import type { HostId, HostProblem, HostUntrusted } from "../Host.ts";

export interface Connected {
  readonly client: Client;
  /** What a person calls the host. */
  readonly name: string;
  readonly user: string;
}

/** Loft's own connections to hosts, one to each for all that needs it. It ends when nobody has needed it for a while. */
export class Connections extends Context.Service<
  Connections,
  {
    /** The one to it, for as long as the scope is open. One that has broken off is made anew for the next who asks. */
    readonly to: (id: HostId) => Effect.Effect<Connected, HostProblem | HostUntrusted, Scope.Scope>;
  }
>()("@loft/plugin-ssh/server/Connections") {}
