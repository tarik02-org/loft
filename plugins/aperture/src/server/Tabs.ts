import type { ProjectId } from "@loft/domain/Project";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

import type { ApertureProblem, Browser, BrowserId, BrowserTab, OpenTab, TabIcon, TabRef } from "../Browser.ts";
import type { SessionRoutes, Target } from "./session.ts";

/** The tabs of browsers. Each is one of Loft's, so they are known also while their browser sleeps. */
export class Tabs extends Context.Service<
  Tabs,
  {
    /** Of the browsers of a project: those that are open, and then those that were closed, the last one first. */
    readonly ofProject: (id: ProjectId) => Effect.Effect<ReadonlyArray<BrowserTab>>;
    /** Asks a running browser for its tabs, and closes those there that a person has closed here. */
    readonly look: (browser: Browser, routes: SessionRoutes) => Effect.Effect<ReadonlyArray<Target>, ApertureProblem>;
    /** The same, unless it sleeps or does not answer. */
    readonly notice: (id: BrowserId) => Effect.Effect<void>;
    /** Opens one for a person. Asked twice with one key, it is the same tab. */
    readonly open: (wanted: OpenTab) => Effect.Effect<TabRef, ApertureProblem>;
    /** The one that was watched last. */
    readonly last: (id: BrowserId) => Effect.Effect<TabRef, ApertureProblem>;
    readonly close: (which: TabRef) => Effect.Effect<void, ApertureProblem>;
    /** Has it stay until somebody closes it. */
    readonly keep: (which: TabRef) => Effect.Effect<void>;
    readonly icon: (which: TabRef) => Effect.Effect<TabIcon | null>;
  }
>()("@loft/plugin-aperture/server/Tabs") {}
