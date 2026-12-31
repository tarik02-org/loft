import * as Duration from "effect/Duration";
import { wakeTime } from "@loft/utils/wallClock";

/** Who puts a project away for less finds it back before they have looked at another one. */
const SHORTEST_SNOOZE = Duration.toMillis("5 minutes");

export const isWorthSnoozing = (resetsAt: number, now: number): boolean => resetsAt - now >= SHORTEST_SNOOZE;

/** `Resets 18:00`, or `Reset 18:00` once that has passed. */
export const resetWords = (resetsAt: number, now: number): string =>
  `${resetsAt > now ? "Resets" : "Reset"} ${wakeTime(resetsAt, now)}`;
