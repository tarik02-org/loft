import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";

import type { Version } from "./versions.ts";

export interface Wanted {
  readonly name: string;
  /** Asked for from outside, by whoever does not know what has come meanwhile: an older one does not take over. */
  readonly onlyIfNewer: boolean;
  /** The running server that asked for this version; allows restarting the same version without honoring stale requests. */
  readonly from?: unknown;
}

/** The server that runs, as others see it. */
export interface Now {
  readonly version: Version;
  readonly isWell: Effect.Effect<boolean>;
  readonly isOnTrial: boolean;
}

/** Where the launcher is told what is wanted, and tells what runs. */
export const makeDesk = Effect.fn("makeDesk")(function* () {
  return {
    wanted: yield* Queue.unbounded<Wanted>(),
    /** Those of them that nobody has started yet, and those on their way into the folder of versions. */
    waiting: new Set<string>(),
    now: yield* Ref.make<Now | undefined>(undefined),
  };
});
export type Desk = Effect.Success<ReturnType<typeof makeDesk>>;
