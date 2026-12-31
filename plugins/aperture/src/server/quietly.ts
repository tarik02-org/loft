import * as Effect from "effect/Effect";

import type { ApertureProblem, BrowserId } from "../Browser.ts";

/** For what nobody waits for: a browser that does not answer now is asked again another time. */
export const quietly =
  (what: string, id: BrowserId) =>
  <A, R>(effect: Effect.Effect<A, ApertureProblem, R>): Effect.Effect<A | undefined, never, R> =>
    Effect.catchTag(effect, "ApertureProblem", (error) =>
      Effect.as(Effect.logDebug(what, { browser: id, error }), undefined),
    );
