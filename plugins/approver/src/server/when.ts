import * as Plural from "@loft/utils/Plural";
import * as DateTime from "effect/DateTime";

// Times in words, as a small model does not count them out by itself.

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const [MINUTE, HOUR, DAY] = [60_000, 3_600_000, 86_400_000];

const two = (part: number): string => String(part).padStart(2, "0");

const dayOf = (at: DateTime.Zoned): string => {
  const { weekDay, year, month, day } = DateTime.toParts(at);
  return `${DAYS[weekDay]} ${year}-${two(month)}-${two(day)}`;
};
const clockOf = (at: DateTime.Zoned): string => {
  const { hour, minute } = DateTime.toParts(at);
  return `${two(hour)}:${two(minute)}`;
};

const agoOf = (passed: number): string => {
  const [count, unit] =
    passed < 2 * HOUR
      ? ([passed / MINUTE, "minute"] as const)
      : passed < 2 * DAY
        ? ([passed / HOUR, "hour"] as const)
        : ([passed / DAY, "day"] as const);
  return count < 1 ? "just now" : `${Plural.count(Math.floor(count), unit)} ago`;
};

/** `Saturday 2027-01-02 21:14, Europe/Kyiv` */
export const timeNow = (now: DateTime.Zoned): string =>
  `${dayOf(now)} ${clockOf(now)}, ${DateTime.zoneToString(now.zone)}`;

/** `yesterday, Friday 2027-01-01 23:50, 21 hours ago` */
export const whenOf = (at: number, now: DateTime.Zoned): string => {
  const then = DateTime.setZone(DateTime.makeUnsafe(at), now.zone);
  const day = dayOf(then);
  const called =
    day === dayOf(now) ? "today, " : day === dayOf(DateTime.subtract(now, { days: 1 })) ? "yesterday, " : "";
  return `${called}${day} ${clockOf(then)}, ${agoOf(DateTime.toEpochMillis(now) - at)}`;
};
