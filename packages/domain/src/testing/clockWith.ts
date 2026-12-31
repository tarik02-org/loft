import type * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import type * as Duration from "effect/Duration";

const nanos = (milliseconds: number) => BigInt(Math.round(milliseconds)) * 1_000_000n;

interface Others {
  /** What time it is, in milliseconds. How long something took is not told by it. */
  readonly now?: () => number;
  /** What tells how long something took, in nanoseconds. */
  readonly monotonic?: () => bigint;
  readonly sleep?: (length: Duration.Duration) => Effect.Effect<void>;
}

/** A clock that is as this one, but for what is given. */
export const clockWith = (
  clock: Clock.Clock,
  {
    now = () => clock.currentTimeMillisUnsafe(),
    monotonic = () => clock.monotonicTimeNanosUnsafe(),
    sleep = (length) => clock.sleep(length),
  }: Others,
): Clock.Clock => ({
  currentTimeMillisUnsafe: now,
  currentTimeMillis: Effect.sync(now),
  currentTimeNanosUnsafe: () => nanos(now()),
  currentTimeNanos: Effect.sync(() => nanos(now())),
  monotonicTimeNanosUnsafe: monotonic,
  monotonicTimeNanos: Effect.sync(monotonic),
  sleep,
});
