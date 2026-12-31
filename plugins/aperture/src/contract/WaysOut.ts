import type { Zones } from "@loft/domain/Zones";
import { Opening } from "@loft/plugin/Opening";
import type { HostClosed, HostPort, PortConnection } from "@loft/plugin/server/PortConnection";
import type * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";

/** One through which browsers may go out. */
export interface WayOut {
  /** What stays the same under another name. */
  readonly row: string;
  readonly name: string;
  /** Whose browsers may. */
  readonly zones: Zones;
  /** Why nothing gets through now, as a sentence, as far as that is known without asking it. */
  readonly whyNot: string | null;
}

/** All of one kind that a plugin has. They are known by its ID: `ssh/web-1`. */
export interface PluginWaysOut {
  /** What several of them are called: `SSH hosts`. */
  readonly title: string;
  readonly list: Effect.Effect<ReadonlyArray<WayOut>>;
  /** Connects from there to another host, whose name is looked up there, until the scope closes. */
  readonly connect: (row: string, to: HostPort) => Effect.Effect<PortConnection, HostClosed, Scope.Scope>;
}

/** What else than environments and proxies the pages of a browser may go out through. */
export class WaysOut extends Opening<WaysOut, PluginWaysOut>()("aperture/WaysOut") {}
