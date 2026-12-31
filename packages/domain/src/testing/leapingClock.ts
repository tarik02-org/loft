import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";

import { clockWith } from "./clockWith.ts";

const MINUTE = 60_000;
const STEP = MINUTE / 2;
/** What goes on after a step gets so long, in real time. */
const PAUSE = Duration.millis(5);

/**
 * The real clock, on which a test lets minutes pass. Pauses of a minute or more, or from `from` on, end only so, in their
 * order, and shorter ones as they do. Limits are among them: a request that goes on meanwhile is over, whatever it would have been answered.
 */
export const makeLeapingClock = ({ from = MINUTE } = {}) => {
  const real = Clock.Clock.defaultValue();
  let ahead = 0;
  const now = () => real.currentTimeMillisUnsafe() + ahead;
  const sleepers = new Set<{ readonly length: number; readonly until: number; readonly wake: () => void }>();
  const clock = clockWith(real, {
    now,
    sleep: (length) =>
      Duration.toMillis(length) < from
        ? real.sleep(length)
        : Effect.callback<void>((resume) => {
            const sleeper = {
              length: Duration.toMillis(length),
              until: now() + Duration.toMillis(length),
              wake: () => resume(Effect.void),
            };
            sleepers.add(sleeper);
            return Effect.sync(() => sleepers.delete(sleeper));
          }),
  });
  const leap = (length: number) => {
    ahead += length;
    for (const sleeper of [...sleepers].filter(({ until }) => until <= now())) {
      sleepers.delete(sleeper);
      sleeper.wake();
    }
    return real.sleep(PAUSE);
  };
  return {
    clock,
    /** Whether something waits for just so long. */
    isWaitedFor: (time: Duration.Input) =>
      [...sleepers].some(({ length }) => length === Duration.toMillis(Duration.fromInputUnsafe(time))),
    pass: Effect.fnUntraced(function* (time: Duration.Input) {
      const steps = Math.ceil(Duration.toMillis(Duration.fromInputUnsafe(time)) / STEP);
      for (let step = 0; step < steps; step += 1) {
        yield* leap(STEP);
      }
    }),
    /**
     * Lets time pass up to the end of the next pause, if that has no more than this left. For what begins a pause anew
     * with each thing that it hears, as nobody knows when it has heard the last: before each look for what comes of it.
     */
    passNext: Effect.fnUntraced(function* (most: Duration.Input) {
      const left = Math.min(...[...sleepers].map(({ until }) => until - now()));
      yield* left <= Duration.toMillis(Duration.fromInputUnsafe(most)) ? leap(Math.max(0, left)) : Effect.void;
    }),
  };
};
