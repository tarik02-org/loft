import type { TerminalId } from "@loft/domain/Terminal";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

import type { HostId, HostProblem, HostUntrusted, Shell } from "../Host.ts";

export interface WantedShell {
  readonly id: HostId;
  readonly tab: string | null;
  readonly folder?: string;
  readonly instead: TerminalId | null;
}

/** Shells on hosts, each a terminal of Loft's own server in which `ssh` runs. */
export class Shells extends Context.Service<
  Shells,
  {
    readonly list: Effect.Effect<ReadonlyArray<Shell>>;
    /** The one of a tab, or of the page of the host; see `openShell` of `SshRpcs`. */
    readonly open: (wanted: WantedShell) => Effect.Effect<void, HostProblem | HostUntrusted>;
    readonly close: (tab: string) => Effect.Effect<void>;
    /** Those of a host go with it, once `remove` has done that. */
    readonly closeWith: <E>(id: HostId, remove: Effect.Effect<void, E>) => Effect.Effect<void, E>;
  }
>()("@loft/plugin-ssh/server/Shells") {}
