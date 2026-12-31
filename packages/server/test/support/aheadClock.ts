import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { clockWith } from "@loft/domain/testing/clockWith";

/** The real clock, which a test puts forward. Sleeps take as long as they do. */
export const makeAheadClock = Effect.map(Clock.Clock, (real) => {
  let ahead = 0;
  const clock = clockWith(real, { now: () => real.currentTimeMillisUnsafe() + ahead });
  return {
    clock,
    put: (milliseconds: number): void => {
      ahead += milliseconds;
    },
  };
});
