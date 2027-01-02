const time = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const day = new Intl.DateTimeFormat(undefined, { month: "numeric", day: "numeric" });
const full = new Intl.DateTimeFormat(undefined, { dateStyle: "long", timeStyle: "short" });

const DAY_MILLISECONDS = 86_400_000;
const startOfDay = (at: number) => new Date(at).setHours(0, 0, 0, 0);

/** `5:21 PM`, `yesterday at 5:21 PM`, `12/24 5:21 PM`. `today` is when this day has begun. */
export function dayAware(at: number, today: number): string {
  const days = Math.round((today - startOfDay(at)) / DAY_MILLISECONDS);
  return days <= 0
    ? time.format(at)
    : days === 1
      ? `yesterday at ${time.format(at)}`
      : `${day.format(at)} ${time.format(at)}`;
}

/** The full date and time. */
export const exactly = (at: number): string => full.format(at);
