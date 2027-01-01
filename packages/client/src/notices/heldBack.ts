import { MOST_WAKES } from "@loft/domain/Settings";
import type { ThreadSettings, WakeLimits } from "@loft/domain/Settings";
import { useFork } from "@loft/plugin/client/effects";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import { useState, useSyncExternalStore } from "react";

/** For less than this there is nothing to decide, and it would only flash up. */
const SHORT_MS = 10_000;

const TIMES = 10;

/** What lets a thread be woken much more often than now; nothing where it is as often as can be. */
export function raised(
  { perMinute, perHour }: WakeLimits,
  locked: { readonly minute: boolean; readonly hour: boolean } = { minute: false, hour: false },
): ThreadSettings | undefined {
  if ((locked.minute || perMinute >= MOST_WAKES) && (locked.hour || perHour >= MOST_WAKES)) {
    return undefined;
  }
  return {
    ...(locked.minute ? {} : { eventWakesPerMinute: Math.min(perMinute * TIMES, MOST_WAKES) }),
    ...(locked.hour ? {} : { eventWakesPerHour: Math.min(perHour * TIMES, MOST_WAKES) }),
  };
}

/** Tells of times whether to say that something waits for them: from when they are known, if they are not near then. */
export function makeWorthSaying() {
  let said: number | undefined;
  return (at: number | undefined, now: number): boolean => {
    const left = at === undefined ? 0 : at - now;
    if (left > SHORT_MS) {
      said = at;
    }
    return left > 0 && said === at;
  };
}

const NOTHING_TO_HEAR = () => () => {};

/** The same for the time at which a thread goes on. It is over to the moment, and not to the minute. */
export function useWorthSaying(at: number | undefined): boolean {
  const [isWorthSaying] = useState(makeWorthSaying);
  /** Only so that it is looked at again. */
  const [, setOver] = useState<number>();
  useFork(
    () =>
      at === undefined
        ? undefined
        : Effect.flatMap(Clock.currentTimeMillis, (now) =>
            at <= now
              ? Effect.void
              : Effect.delay(
                  Effect.sync(() => {
                    setOver(at);
                  }),
                  at - now + 1,
                ),
          ),
    [at],
  );
  return useSyncExternalStore(NOTHING_TO_HEAR, () => isWorthSaying(at, Date.now()));
}
