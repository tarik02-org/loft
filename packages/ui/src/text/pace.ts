// Text comes in lumps, a few times a second. It is shown evenly instead, a little behind.

/** The longest that something is held back, in milliseconds, and the shortest. */
const LONGEST = 280;
const SHORTEST = 80;
/** How much longer than from one lump to the next it takes to show one, as the next may be late. */
const SPARE = 1.25;

interface Pace {
  /** Tells how long the text is by now. */
  readonly came: (length: number, now: number) => void;
  /** How much of it to show. */
  readonly shownAt: (now: number) => number;
}

/** What is there at first is shown at once. Times are in milliseconds, of any clock. */
export function makePace(first: number, start: number): Pace {
  let length = first;
  let shown = first;
  let last = start;
  let cameAt = start;
  let gap = LONGEST / SPARE;
  /** Up to where all has to be shown by when. */
  let due: ReadonlyArray<{ readonly length: number; readonly at: number }> = [];

  const shownAt = (now: number) => {
    // As slowly as it can be while nothing is late.
    const speed = Math.max(0, ...due.map((one) => (one.length - shown) / Math.max(1, one.at - last)));
    const late = Math.max(0, ...due.filter(({ at }) => at <= now).map((one) => one.length));
    shown = Math.min(length, Math.max(shown + speed * Math.max(0, now - last), late));
    last = now;
    due = due.filter((one) => one.length > shown);
    return Math.floor(shown);
  };
  return {
    came: (next, now) => {
      if (next === length) {
        return;
      }
      shownAt(now);
      if (next < length) {
        // An answer may begin again.
        length = next;
        shown = next;
        due = [];
        return;
      }
      // A pause says nothing of how fast it comes.
      gap += (Math.min(now - cameAt, LONGEST) - gap) * 0.3;
      cameAt = now;
      length = next;
      due = [...due, { length, at: now + Math.min(LONGEST, Math.max(SHORTEST, gap * SPARE)) }];
    },
    shownAt,
  };
}

/** The least time from one step to the next, in milliseconds. A screen may have 240 frames a second, and nobody sees as many steps. */
const STEP = 11;
/** All steps together take no more than this part of the time: a long list is read again with each, and the rest of the page has things to do too. */
const SHARE = 1 / 4;
/** But no step waits for longer than this. */
const LONGEST_STEP = 100;

interface Steps {
  /** Whether it is time for another one. */
  readonly isDue: (now: number) => boolean;
  /** Tells when one was, and how long it took to draw. */
  readonly took: (at: number, milliseconds: number) => void;
}

/** When a text that grows is drawn again. */
export function makeSteps(): Steps {
  let last = -Infinity;
  let usual = 0;
  return {
    isDue: (now) => now - last >= Math.min(LONGEST_STEP, Math.max(STEP, usual / SHARE)),
    took: (at, milliseconds) => {
      last = at;
      // One that took long by chance is not to hold up the next ones.
      usual += (milliseconds - usual) * 0.3;
    },
  };
}
