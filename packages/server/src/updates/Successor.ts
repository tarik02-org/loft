import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Semaphore from "effect/Semaphore";

import type { BundleAbout } from "../site/BundleAbout.ts";
import type { Failed } from "../site/launching.ts";

/** The version that is to take the place of the one that runs: a newer one, or a build that an agent has made. */
export class Successor extends Context.Service<
  Successor,
  {
    /** Whether there is a launcher, which alone can have another version take the place of this one. */
    readonly isLaunched: boolean;
    /** Whether it is one of several, which share the work by their addresses. Two versions at one of these can't. */
    readonly isClustered: boolean;
    /** What the bundle says that runs. There is none for the sources. */
    readonly own: typeof BundleAbout.Type | undefined;
    /** With a folder for each version. */
    readonly folder: string;
    /** For whoever writes into it. */
    readonly inTurn: Semaphore.Semaphore;
    /** Has the launcher start one that is whole there, or the one that it came with. */
    readonly start: (version: string) => Effect.Effect<void>;
    /** The one that was started last from here, unless it did not get well. */
    readonly going: Effect.Effect<string | undefined>;
    /** The last one that did not get well. */
    readonly failed: Effect.Effect<typeof Failed.Type | undefined>;
  }
>()("@loft/server/updates/Successor") {}
