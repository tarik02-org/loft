import type { PortConnection } from "@loft/plugin/server/PortConnection";
import type { ProjectId } from "@loft/domain/Project";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import type * as Stream from "effect/Stream";

import type { ApertureProblem, Browser, BrowserId } from "../Browser.ts";
import type { Blocked, Go, Proxy, ProxyId, SaidWay, SaveProxy, TryProxy, Way, WayId, WayPlace } from "../Way.ts";
import type { Routing } from "./routing.ts";
import type { NotConnected } from "./tunnel/socks.ts";

/** Through what the pages of browsers go out, and what of that Loft carries itself. */
export class Ways extends Context.Service<
  Ways,
  {
    readonly proxies: Effect.Effect<ReadonlyArray<Proxy>>;
    readonly save: (proxy: SaveProxy) => Effect.Effect<Proxy, ApertureProblem>;
    readonly remove: (id: ProxyId) => Effect.Effect<void>;
    /** Those that a place may choose from, environments first. Those of other zones are none of them. */
    readonly offered: (place: WayPlace) => Effect.Effect<ReadonlyArray<Way>>;
    /** What new browsers of a project have; nothing for Aperture's own server. */
    readonly usual: (id: ProjectId) => Effect.Effect<WayId | undefined>;
    /** What is said of a browser, what is about one site first. Nothing for Aperture's own server. */
    readonly ofBrowser: (id: BrowserId) => Effect.Effect<ReadonlyArray<SaidWay>>;
    /** Keeps it. Sessions go by it once they are told: that is up to `Tunnels`. */
    readonly say: (go: Go) => Effect.Effect<void>;
    /** Fails for one that the project may not use, with why. */
    readonly mustBeFor: (id: ProjectId, way: WayId) => Effect.Effect<void, ApertureProblem>;
    readonly browsersWith: (way: WayId) => Effect.Effect<ReadonlyArray<BrowserId>>;
    /**
     * What a session goes by for it. What cannot be had, as of a proxy that is gone, leads to Loft, which lets nothing
     * through and says why: nothing goes out another way by itself.
     */
    readonly routing: (browser: Pick<Browser, "id" | "projectId">) => Effect.Effect<Routing>;
    /** The same for a proxy that is not kept yet. */
    readonly routingBy: (proxy: TryProxy) => Effect.Effect<Routing, ApertureProblem>;
    /** Connects a page to a host through the way that its browser has for it. */
    readonly connect: (
      browser: Pick<Browser, "id" | "projectId">,
      host: string,
      port: number,
    ) => Effect.Effect<PortConnection, NotConnected, Scope.Scope>;
    /** What was in the way of pages since then, in milliseconds since the epoch. */
    readonly blockedSince: (id: BrowserId, at: number) => ReadonlyArray<Blocked>;
    readonly blocked: Stream.Stream<Blocked>;
  }
>()("@loft/plugin-aperture/server/Ways") {}
