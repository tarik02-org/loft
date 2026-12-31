import type { Stored } from "@loft/database/Store";
import * as Context from "effect/Context";
import * as Schema from "effect/Schema";

import type { BrowserId } from "../Browser.ts";
import { WayId } from "../Way.ts";
import type { Proxy, ProxyId } from "../Way.ts";

export const KeptWay = Schema.Struct({ site: Schema.String, way: WayId });
export type KeptWay = typeof KeptWay.Type;

/** Proxies, and through what browsers go out. */
export class WayStore extends Context.Service<
  WayStore,
  {
    /** By their names. */
    readonly proxies: Stored<ReadonlyArray<Proxy>>;
    /** Makes it, or has the one with this ID be so. */
    readonly put: (proxy: Proxy) => Stored<void>;
    /** Browsers that go out through it still say so. */
    readonly remove: (id: ProxyId) => Stored<void>;
    readonly ofBrowser: (id: BrowserId) => Stored<ReadonlyArray<KeptWay>>;
    /** Has a site have this way, or none of its own any more. */
    readonly say: (id: BrowserId, site: string, way: WayId | null) => Stored<void>;
    readonly browsersWith: (way: WayId) => Stored<ReadonlyArray<BrowserId>>;
  }
>()("@loft/plugin-aperture/server/WayStore") {}
