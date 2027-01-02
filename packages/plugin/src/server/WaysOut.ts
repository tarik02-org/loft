import type { Zones } from "@loft/domain/Zones";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";

import { Opening } from "../Opening.ts";
import type { Added } from "../Opening.ts";
import type { HostClosed, HostPort, PortConnection } from "./PortConnection.ts";

/** One through which others may go out: pages of browsers, or Loft itself to a service that only this one reaches. */
export interface WayOut {
  /** What stays the same under another name. */
  readonly row: string;
  readonly name: string;
  /** Who may. */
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

/** What else than environments and proxies a connection may go out through. Who connects asks for all there are. */
export class WaysOut extends Opening<
  WaysOut,
  PluginWaysOut,
  { readonly all: Effect.Effect<ReadonlyArray<Added<PluginWaysOut>>> }
>()("@loft/plugin/server/WaysOut") {}

/** All that there are now, each by an ID that one can keep: `ssh/<row>`. */
export const waysThere = Effect.fn("waysThere")(function* (waysOut: WaysOut["Service"]) {
  const all = yield* Effect.forEach(yield* waysOut.all, ({ by, thing: { title, list, connect } }) =>
    Effect.map(list, (ways) =>
      ways.map((way) => ({
        ...way,
        id: `${by}/${way.row}`,
        /** The plugin that has it, and what it calls them. */
        by,
        title,
        connect: (to: HostPort) => connect(way.row, to),
      })),
    ),
  );
  return all.flat();
});
