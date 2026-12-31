// How much of a thread is read at once: whole turns, for as long as they are not too many and not too long.

export interface PageSize {
  readonly turns: number;
  readonly items: number;
}

/** To open a thread: some screens of it. */
export const LAST: PageSize = { turns: 10, items: 300 };
/** Further up, where a person scrolls on: more, so that there are fewer to wait for. */
export const OLDER: PageSize = { turns: 40, items: 1200 };
/** Above a place that somebody goes to. */
export const ABOVE: PageSize = { turns: 3, items: 100 };

/** Below it. */
export const BELOW: PageSize = { turns: 10, items: 300 };

/** What a branch shows before some position, the last first, and one more of each than a page takes. */
export interface Behind {
  readonly items: ReadonlyArray<{
    readonly position: number;
    /** Whether it is a message or says something, so that no row on the page has things on both sides of it. */
    readonly isBreak: boolean;
  }>;
  /** Where its turns begin. */
  readonly turns: ReadonlyArray<number>;
}

/** The last position before a page; 0 if it has all there is. */
export function beginOf({ items, turns }: Behind, size: PageSize): number {
  if (items.length <= size.items && turns.length <= size.turns) {
    return 0;
  }
  const inReach = items.slice(0, size.items);
  const lowest = items.length > size.items ? (inReach.at(-1)?.position ?? 0) : 0;
  const whole = turns.slice(0, size.turns).findLast((first) => first >= lowest);
  // If the turn is longer than a page, only its end is in it.
  const cut = inReach.slice(size.items / 2).findLast(({ isBreak }) => isBreak)?.position ?? lowest;
  const begin = whole ?? cut;
  // Not just the one below: positions have gaps where a branch leaves another, and versions begin there.
  return items.find(({ position }) => position < begin)?.position ?? 0;
}

/** The same of what it shows after some position, the first one first. */
export type Ahead = Behind;

/** The last position in a page, and whether the turn that it is in goes on behind it. */
interface End {
  readonly upTo: number;
  readonly goesOn: boolean;
}

/** Where a page ends that begins after some position; nothing if it has all there is. */
export function endOf({ items, turns }: Ahead, size: PageSize): End | undefined {
  if (items.length <= size.items && turns.length <= size.turns) {
    return undefined;
  }
  const inReach = items.slice(0, size.items);
  // The next one may be the first that is not in it.
  const next = items[size.items]?.position ?? Infinity;
  const whole = turns.slice(0, size.turns + 1).findLast((first) => first <= next && first !== items[0]?.position);
  const cut = inReach.slice(size.items / 2).findLast(({ isBreak }) => isBreak)?.position ?? next;
  const end = whole ?? cut;
  const last = inReach.findLast(({ position }) => position < end);
  return last && { upTo: last.position, goesOn: whole === undefined };
}
