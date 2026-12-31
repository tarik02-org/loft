import { waitFor } from "@loft/domain/testing/waiting";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";

import { clockWith } from "@loft/domain/testing/clockWith";

interface Sleeper {
  readonly until: number;
  readonly length: number;
  readonly wake: () => void;
}

/** Waits in real time. */
const becomes = (is: () => boolean) =>
  Effect.sync(is).pipe(
    // An hour has many rounds, so it looks more often than other waits do.
    Effect.repeat({ until: (yes) => yes, schedule: Schedule.spaced("1 millis") }),
    waitFor("those who sleep by this clock"),
  );

/**
 * A clock for a part of the server that works in rounds, with so much time between them. It stands still while a round
 * goes on, and while anything is waited for with that `patience`, so that nothing real takes too long for it. An hour of
 * rounds takes as long as their work does.
 */
export const makeVirtualClock = (options: { readonly round: Duration.Input; readonly patience: Duration.Input }) => {
  const between = Duration.toMillis(Duration.fromInputUnsafe(options.round));
  const patience = Duration.toMillis(Duration.fromInputUnsafe(options.patience));
  let now = Date.now();
  const sleepers = new Set<Sleeper>();
  const clock = clockWith(Clock.Clock.defaultValue(), {
    now: () => now,
    monotonic: () => BigInt(now) * 1_000_000n,
    sleep: (duration) =>
      Effect.callback<void>((resume) => {
        const length = Duration.toMillis(duration);
        const sleeper = { until: now + length, length, wake: () => resume(Effect.void) };
        sleepers.add(sleeper);
        return Effect.sync(() => sleepers.delete(sleeper));
      }),
  });
  const isAsleep = (length: number) => [...sleepers].some((sleeper) => sleeper.length === length);
  return {
    clock,
    now: () => now,
    /** Waits in real time until something sleeps for just so long. */
    asleep: (length: Duration.Input) => becomes(() => isAsleep(Duration.toMillis(Duration.fromInputUnsafe(length)))),
    /** Lets so much time go by, and waits for the last round in it. */
    pass: Effect.fnUntraced(function* (time: Duration.Input) {
      const end = now + Duration.toMillis(Duration.fromInputUnsafe(time));
      for (;;) {
        yield* becomes(() => isAsleep(between) && !isAsleep(patience));
        const next = Math.min(...Array.from(sleepers, ({ until }) => until));
        if (next > end) {
          now = end;
          return;
        }
        now = Math.max(now, next);
        for (const sleeper of [...sleepers].filter(({ until }) => until <= now)) {
          sleepers.delete(sleeper);
          sleeper.wake();
        }
      }
    }),
  };
};
