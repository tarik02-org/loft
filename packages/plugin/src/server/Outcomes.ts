import type { Outcome } from "@loft/domain/ProjectOutcome";
import type * as Effect from "effect/Effect";

import { Opening } from "../Opening.ts";

export interface KnownOutcomes {
  /**
   * What the plugin knows of the work of projects, from what it has stored: it is asked often, and has nobody else to ask.
   * It says nothing of those that it knows nothing of. The app asks again as a topic of the plugin changes.
   */
  readonly all: Effect.Effect<ReadonlyArray<Outcome>>;
}

/**
 * Says of projects that their work is done, or not yet. One that is done settles after an hour in which nothing happens there,
 * unless any plugin says "not yet". Whether somebody works, waits or asks there, Loft knows itself.
 */
export class Outcomes extends Opening<Outcomes, KnownOutcomes>()("@loft/plugin/server/Outcomes") {}
