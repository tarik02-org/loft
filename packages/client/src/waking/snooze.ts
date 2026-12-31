const HOUR = 3_600_000;
const MORNING = 9;
const EVENING = 18;

interface SnoozeOption {
  readonly label: string;
  readonly until: number;
}

/** That many days from now, at an hour of the clock on the wall. */
const onDay = (now: Date, days: number, hour: number): number =>
  new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, hour).getTime();

/** The morning of the next day. */
export const tomorrow = (at: number): number => onDay(new Date(at), 1, MORNING);

/** The times people mean, those that are still to come. */
export function snoozeOptions(at: number): ReadonlyArray<SnoozeOption> {
  const now = new Date(at);
  const toMonday = (8 - now.getDay()) % 7 || 7;
  return [
    { label: "In an hour", until: at + HOUR },
    // Not when the evening is as near as the hour above.
    ...(now.getHours() < EVENING - 1 ? [{ label: "This evening", until: onDay(now, 0, EVENING) }] : []),
    { label: "Tomorrow", until: tomorrow(at) },
    ...(toMonday === 1 ? [] : [{ label: "Next week", until: onDay(now, toMonday, MORNING) }]),
  ];
}
