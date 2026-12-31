import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";

import { clockWith } from "@loft/domain/testing/clockWith";

const real = Effect.runSync(Clock.Clock);

/**
 * The real clock, on which no pause of a minute or more ever ends: that of all servers in tests that have no other. What
 * a server only looks for now and then does not come in time so, and a test fails where nobody said that there was
 * something, in place of taking a minute.
 */
export const withoutMinutes: Clock.Clock = clockWith(real, {
  sleep: (duration) => (Duration.toMillis(duration) >= 60_000 ? Effect.never : real.sleep(duration)),
});

/**
 * That clock, but for a server's own pauses of just these lengths, which take so much of their time. A limit of the
 * same length ends as early, so name none that something real has to keep.
 */
export const hastenedTo = (share: number, ...lengths: ReadonlyArray<Duration.Input>): Clock.Clock => {
  const short = new Set(lengths.map((length) => Duration.toMillis(length)));
  return clockWith(withoutMinutes, {
    sleep: (duration) =>
      withoutMinutes.sleep(short.has(Duration.toMillis(duration)) ? Duration.times(duration, share) : duration),
  });
};

/** To a tenth. */
export const hastened = (...lengths: ReadonlyArray<Duration.Input>) => hastenedTo(0.1, ...lengths);
