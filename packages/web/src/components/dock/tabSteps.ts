/** Where a tab stood in its strip, from the left edge of what is seen of that. */
export interface Stood {
  readonly left: number;
  readonly width: number;
}

/** What a tab begins with, so that all stand where they did: its width, and the free room on both sides of it. */
export interface TabStart {
  readonly width: number;
  readonly before: number;
  readonly behind: number;
}

/**
 * With what the tabs of a strip begin after one came or went. It is room that moves them and no transform: that would
 * have the strip scroll, and a text that gets more room would be stretched. `end` is where the strip ended, behind which
 * the "+" is, and `scrolled` how far it is scrolled now. One that is new has no width yet.
 */
export function startsOf(
  tabs: ReadonlyArray<Stood | undefined>,
  { end, scrolled }: { readonly end: number; readonly scrolled: number },
): ReadonlyArray<TabStart> {
  let at = -scrolled;
  const starts = tabs.map((stood): TabStart => {
    if (stood === undefined) {
      return { width: 0, before: 0, behind: 0 };
    }
    const before = stood.left - at;
    at = stood.left + stood.width;
    return { width: stood.width, before, behind: 0 };
  });
  const last = starts.at(-1);
  // Of one that is scrolled the last tab ends behind that.
  return last === undefined ? [] : [...starts.slice(0, -1), { ...last, behind: last.behind + Math.max(0, end - at) }];
}
