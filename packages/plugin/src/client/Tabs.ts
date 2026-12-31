import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import { useContext, useSyncExternalStore } from "react";

import type { TabAddress } from "./Tab.ts";
import { OpenTabsContext } from "../host/clientContexts.ts";
import { missing } from "../host/missing.ts";
import { useService } from "../host/services.ts";

/** The tabs of a project. Effects take it by `yield* Tabs`, and components in a project by `useTabs()`. */
export class Tabs extends Context.Service<
  Tabs,
  {
    /**
     * Opens one, or shows the one there is, for a person who has just pressed something. Where it comes up is said by its
     * kind (`area`), by what the person has moved, and by how they pressed: `docs/internals/interface.md`.
     */
    readonly open: (address: TabAddress) => Effect.Effect<void>;
    /** The same for what an agent opens or uses: it comes up behind the others, with a mark. */
    readonly offer: (address: TabAddress) => Effect.Effect<void>;
    /**
     * Takes a tab away that is in sight, and otherwise shows it: the one that is there, the one that this took away last,
     * or `address`. With `alike`, all of its kind count as one.
     */
    readonly toggle: (address: TabAddress, alike?: (other: TabAddress) => boolean) => Effect.Effect<void>;
    /** Takes one away, as what it was of is gone. */
    readonly close: (address: TabAddress) => Effect.Effect<void>;
    /** Puts another one in its place, in front only if it was, and where the person was in it, they are in the other. */
    readonly replace: (address: TabAddress, next: TabAddress) => Effect.Effect<void>;
    /** Whether the person is in this one now. */
    readonly isActive: (address: TabAddress) => Effect.Effect<boolean>;
  }
>()("@loft/plugin/client/Tabs") {}

export const useTabs = (): Tabs["Service"] => useService(Tabs);

/** The tabs of plugins that a project shows, also those that are behind others. */
export function useOpenTabs(): ReadonlyArray<TabAddress> {
  const { get, subscribe } = useContext(OpenTabsContext) ?? missing();
  return useSyncExternalStore(subscribe, get);
}
