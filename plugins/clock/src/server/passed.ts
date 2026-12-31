import * as Plural from "@loft/utils/Plural";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";

/** A shorter break is none: an agent would only read of the time again and again. */
const BREAK = Duration.toMillis("1 hour");
/** From then on it is told in days. */
const DAYS = 48;

/** How long an agent was quiet, and what time it is now; nothing after a short break, or if it has said nothing yet. */
export function passed(since: number | undefined, now: number, zone: DateTime.TimeZone): string | undefined {
  if (since === undefined || now - since <= BREAK) {
    return undefined;
  }
  const hours = Math.floor((now - since) / Duration.toMillis("1 hour"));
  const time = hours < DAYS ? Plural.count(hours, "hour") : Plural.count(Math.floor(hours / 24), "day");
  const there = DateTime.makeUnsafe(now).pipe(DateTime.setZone(zone));
  const day = DateTime.format(there, { locale: "en", weekday: "long" });
  const clock = DateTime.formatIsoOffset(there).slice(0, 16).replace("T", " ");
  return `${time} passed since your last turn. It is ${day}, ${clock} now, ${DateTime.zoneToString(zone)}.`;
}
