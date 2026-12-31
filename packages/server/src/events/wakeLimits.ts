import type { WakeLimits } from "@loft/domain/Settings";

const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;

/**
 * From when on the next one may begin, in milliseconds: at once while there is room both in the last minute and in the
 * last hour. `before` are the times of those there were, the last one first.
 */
export const allowedFrom = (before: ReadonlyArray<number>, { perMinute, perHour }: WakeLimits): number =>
  Math.max((before[perMinute - 1] ?? -MINUTE) + MINUTE, (before[perHour - 1] ?? -HOUR) + HOUR);
