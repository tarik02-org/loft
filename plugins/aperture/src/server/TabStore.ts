import type { Stored } from "@loft/database/Store";
import type { ProjectId } from "@loft/domain/Project";
import * as Context from "effect/Context";
import * as Schema from "effect/Schema";

import { BrowserTab } from "../Browser.ts";
import type { BrowserId, TabIcon, TabRef } from "../Browser.ts";

/** How many closed tabs a browser remembers. */
export const REMEMBERED = 30;

/** A tab as it is known, and whether somebody closed it while its browser slept: it is to be closed there too. */
export const KnownTab = Schema.Struct({ ...BrowserTab.fields, isUnwanted: Schema.Boolean });
export type KnownTab = typeof KnownTab.Type;

/** Tabs of browsers as they were seen last. Open ones go first, then those that were closed last. */
export class TabStore extends Context.Service<
  TabStore,
  {
    readonly all: Stored<ReadonlyArray<BrowserTab>>;
    readonly ofProject: (id: ProjectId) => Stored<ReadonlyArray<BrowserTab>>;
    readonly ofBrowser: (id: BrowserId) => Stored<ReadonlyArray<KnownTab>>;
    readonly get: (tab: TabRef) => Stored<KnownTab | undefined>;
    /**
     * What a look at a browser has found: tabs that are there, as they are now, and those that are not any more. One that
     * is unwanted stays closed until it is really gone.
     */
    readonly seen: (
      id: BrowserId,
      there: ReadonlyArray<Pick<BrowserTab, "tab" | "title" | "url">>,
      gone: ReadonlyArray<number>,
    ) => Stored<void>;
    /** Somebody closes it, whether it is known or not. */
    readonly close: (tab: TabRef) => Stored<void>;
    readonly icon: (id: BrowserId, site: string) => Stored<TabIcon | undefined>;
    readonly keepIcon: (id: BrowserId, site: string, icon: TabIcon) => Stored<void>;
  }
>()("@loft/plugin-aperture/server/TabStore") {}
