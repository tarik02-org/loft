/** Where somebody is among the versions of a craft. */
interface Place {
  readonly label: string;
  /** What is shown before and behind it: the number of a version, or `newest`, which is followed. */
  readonly back: number | "newest" | undefined;
  readonly on: number | "newest" | undefined;
}

/**
 * The versions there are, and behind them the file as it is now, if no agent has shown it like that.
 *
 * @param last the number of the last version, 0 if there is none.
 * @param now the version that the file is now; `null` if it is none.
 * @param chosen the version that somebody went to; without it the newest one is followed.
 */
export function placeOf(last: number, now: number | null, chosen: number | undefined): Place {
  const end = now === null ? last + 1 : last;
  const at = Math.min(chosen ?? end, end);
  const to = (one: number) => (one < 1 || one > end ? undefined : one === end ? "newest" : one);
  return {
    label: last === 0 ? "" : at > last ? "Now" : `Version ${at} of ${last}`,
    back: to(at - 1),
    on: to(at + 1),
  };
}
