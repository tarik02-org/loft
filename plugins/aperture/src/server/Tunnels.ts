import type { ProjectId } from "@loft/domain/Project";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";

import type { ApertureProblem, Browser, ServerId } from "../Browser.ts";
import type { Go, WayId } from "../Way.ts";
import type { Meant } from "./Ports.ts";

/**
 * - `Site`: whoever has that name in the world.
 * - `Port`: a port of an environment of the project.
 * - `Elsewhere`: another way that somebody has set, or one that is not known. What is a site's own does not belong there.
 */
export type LeadsTo =
  | { readonly _tag: "Site" }
  | ({ readonly _tag: "Port" } & Pick<Meant, "environmentId" | "environment" | "port">)
  | { readonly _tag: "Elsewhere" };

/**
 * The tunnels by which browsers reach environments. A browser has one while somebody watches it or an agent uses it: an
 * attached tunnel would keep its session awake for good.
 */
export class Tunnels extends Context.Service<
  Tunnels,
  {
    /** An agent uses this browser now. It waits a moment until the tunnel is there, or says why there can be none. */
    readonly use: (browser: Browser) => Effect.Effect<void, ApertureProblem>;
    /** Somebody watches this browser until the scope closes. */
    readonly watch: (browser: Browser) => Effect.Effect<void, never, Scope.Scope>;
    /** Has browsers that are awake go by the addresses that a project has now. */
    readonly refresh: (id: ProjectId) => Effect.Effect<void>;
    /** Apertures whose sessions took no tunnel when it was tried last. */
    readonly unable: Effect.Effect<ReadonlyArray<ServerId>>;
    /**
     * Where a page of this browser comes to by an address, by what the project says and what the session goes by now. A
     * redirect leads on, so ask of the address that a page has.
     */
    readonly leadsTo: (browser: Browser, url: string) => Effect.Effect<LeadsTo, ApertureProblem>;
    /**
     * Has a browser go out another way to a site from now on. One that sleeps is woken for it, as its pages would else
     * come back the old way. If its session does not take it, all is as before.
     */
    readonly go: (browser: Browser, go: Omit<Go, "browserId">) => Effect.Effect<void, ApertureProblem>;
    /** Has browsers that are awake go by what a way out is now. */
    readonly rerouted: (way: WayId) => Effect.Effect<void>;
    /** Leaves the session as it was before. */
    readonly leave: (browser: Browser) => Effect.Effect<void>;
  }
>()("@loft/plugin-aperture/server/Tunnels") {}
