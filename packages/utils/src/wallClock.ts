import * as DateTime from "effect/DateTime";

// Times as people read them off the clock on their wall, where this runs.

const DAY = 24 * 3_600_000;

const time = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const weekday = new Intl.DateTimeFormat(undefined, { weekday: "short" });
const day = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });

const here = (at: number) => DateTime.makeZonedUnsafe(at, { timeZone: DateTime.zoneMakeLocal() });
const startOfDay = (at: number) => DateTime.toEpochMillis(DateTime.startOf(here(at), "day"));

/** A time that is to come: `18:00`, `Tue 9:00`, `12 Jan`. */
export function wakeTime(until: number, now: number): string {
  const days = Math.round((startOfDay(until) - startOfDay(now)) / DAY);
  return days === 0
    ? time.format(until)
    : Math.abs(days) < 7
      ? `${weekday.format(until)} ${time.format(until)}`
      : day.format(until);
}

/** The day there: `2026-12-25`. */
export const dayHere = (at: number): string => DateTime.formatIsoDate(here(at));

/** A time as a field for one has it, without a zone. */
export const fieldTime = (at: number): string => DateTime.formatIsoOffset(here(at)).slice(0, 16);

/** The time zone of the person, as the place says it that this runs in: `Europe/Kyiv`. */
export const zoneHere = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone;
