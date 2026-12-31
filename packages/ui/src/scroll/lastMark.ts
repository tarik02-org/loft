import type { Rows } from "#/scroll/anchor.ts";

/** How many rows are remembered: the last ones may be gone, or have only just come. */
const ROWS = 6;
/** So long, in milliseconds, a row has just come: what is there since before stays, and that one still gets its place. */
const COMES = 400;

interface Mark {
  /** The row itself: it may have another ID by now, and another one the ID that it had. */
  readonly element: Element;
  readonly top: number;
  readonly since: number;
  /** Where its blocks are. */
  readonly parts: ReadonlyArray<number>;
}

/**
 * How far something has gone as it is drawn, in whole pixels of the screen, as a scroller goes by those too: with less
 * than one between them, what is to be still would tremble.
 */
const drawnFrom = (before: number, after: number, origin: number) => {
  const pixels = window.devicePixelRatio || 1;
  const drawnAt = (top: number) => Math.round((origin + top) * pixels);
  return (drawnAt(after) - drawnAt(before)) / pixels;
};

/** The last ones that are there and do not fold away, the very last one first. */
const lastOf = (all: Rows) => {
  const last: Array<{ readonly index: number; readonly element: Element }> = [];
  for (let index = all.count - 1; index >= 0 && last.length < ROWS; index -= 1) {
    const element = all.elementAt?.(index);
    if (element !== undefined && element.closest("[inert]") === null) {
      last.push({ index, element });
    }
  }
  return last;
};

/** What is last, and how far from the top of all: that tells what has come or gone above it. */
export function makeLastMark(rows: () => Rows, scroller: Element) {
  let marks: ReadonlyArray<Mark> | undefined;
  return {
    isSet: () => marks !== undefined,
    set: () => {
      const all = rows();
      const now = performance.now();
      const before = marks;
      marks = lastOf(all).map(({ index, element }, distance) => ({
        element,
        top: all.placeAt(index)?.top ?? 0,
        since: before === undefined ? -Infinity : (before.find((mark) => mark.element === element)?.since ?? now),
        parts: distance === 0 ? (all.partsAt?.(index) ?? []).map((part) => part().top) : [],
      }));
    },
    /** How much has come above it since; nothing where all that was there is gone. */
    moved: (): number | undefined => {
      const all = rows();
      const now = performance.now();
      const there = lastOf(all).flatMap(({ index, element }) => {
        const mark = marks?.find((one) => one.element === element);
        return mark === undefined ? [] : [{ index, mark }];
      });
      const last = there.find(({ mark }) => now - mark.since > COMES) ?? there.at(-1);
      if (last === undefined) {
        return undefined;
      }
      const { index, mark } = last;
      const parts = mark.parts.length === 0 ? [] : (all.partsAt?.(index) ?? []);
      const part = Math.min(parts.length, mark.parts.length) - 1;
      const [before, after] = [mark.parts[part], parts[part]?.()];
      const origin = scroller.getBoundingClientRect().top;
      return before === undefined || after === undefined
        ? drawnFrom(mark.top, all.placeAt(index)?.top ?? mark.top, origin)
        : drawnFrom(before, after.top, origin);
    },
    forget: () => {
      marks = undefined;
    },
  };
}
