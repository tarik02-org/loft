// How much of a thread is read at once: whole turns, for as long as they are not too many, not too long and not too large.

export interface PageSize {
  readonly turns: number;
  readonly items: number;
  /** About how many characters go to the app. One item that has more is there all the same. */
  readonly size?: number;
}

/** To open a thread: some screens of it. */
export const LAST: PageSize = { turns: 10, items: 300, size: 48_000 };
/** Further up, where a person scrolls on: more, so that there are fewer to wait for. */
export const OLDER: PageSize = { turns: 40, items: 1200, size: 96_000 };
/** Above a place that somebody goes to. */
export const ABOVE: PageSize = { turns: 3, items: 100, size: 16_000 };

/** Below it. */
export const BELOW: PageSize = { turns: 10, items: 300, size: 32_000 };

/** What a branch shows before some position, the last first, and one more of each than a page takes. */
export interface Behind {
  readonly items: ReadonlyArray<{
    readonly position: number;
    /** Whether it is a message or says something, so that no row on the page has things on both sides of it. */
    readonly isBreak: boolean;
    /** About how many characters of it go to the app. */
    readonly size: number;
  }>;
  /** Where its turns begin. */
  readonly turns: ReadonlyArray<number>;
}

/** A turn by where it begins, and how many characters there are of what it changed in files. */
export interface Changed {
  readonly first: number;
  readonly size: number;
}

/**
 * With what each turn has changed counted to the item of it that is read first. Not of the turn that a page begins with:
 * that comes in any case, and would else be read item by item.
 */
export const withChanges = (items: Behind["items"], turns: ReadonlyArray<Changed>): Behind => {
  const turnOf = (position: number) =>
    turns.reduce<Changed | undefined>(
      (found, turn) => (turn.first <= position && turn.first > (found?.first ?? -1) ? turn : found),
      undefined,
    );
  const [begin] = items;
  const counted = new Set<Changed | undefined>([undefined, begin && turnOf(begin.position)]);
  return {
    turns: turns.map(({ first }) => first),
    items: items.map((item) => {
      const turn = turnOf(item.position);
      if (turn === undefined || counted.has(turn)) {
        return item;
      }
      counted.add(turn);
      return { ...item, size: item.size + turn.size };
    }),
  };
};

/** As many of them as a page takes, and at least one. */
function inReachOf(items: Behind["items"], most: PageSize): Behind["items"] {
  let size = 0;
  const over = items.findIndex((item, index) => {
    size += item.size;
    return index === most.items || (index > 0 && size > (most.size ?? Infinity));
  });
  return over === -1 ? items : items.slice(0, over);
}

/** Whether a page has room for all of it. */
export const isWithin = ({ items, turns }: Behind, size: PageSize): boolean =>
  turns.length <= size.turns && inReachOf(items, size).length === items.length;

/** The last position before a page; 0 if it has all there is. */
export function beginOf({ items, turns }: Behind, size: PageSize): number {
  if (isWithin({ items, turns }, size)) {
    return 0;
  }
  const inReach = inReachOf(items, size);
  const lowest = items.length > inReach.length ? (inReach.at(-1)?.position ?? 0) : 0;
  const whole = turns.slice(0, size.turns).findLast((first) => first >= lowest);
  // If the turn is longer than a page, only its end is in it.
  const cut = inReach.slice(inReach.length / 2).findLast(({ isBreak }) => isBreak)?.position ?? lowest;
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
  if (isWithin({ items, turns }, size)) {
    return undefined;
  }
  const inReach = inReachOf(items, size);
  // The next one may be the first that is not in it.
  const next = items[inReach.length]?.position ?? Infinity;
  const whole = turns.slice(0, size.turns + 1).findLast((first) => first <= next && first !== items[0]?.position);
  // Not before the first one, or there would be nothing in it.
  const cut = inReach.slice(Math.max(1, inReach.length / 2)).findLast(({ isBreak }) => isBreak)?.position ?? next;
  const end = whole ?? cut;
  const last = inReach.findLast(({ position }) => position < end);
  return last && { upTo: last.position, goesOn: whole === undefined };
}
