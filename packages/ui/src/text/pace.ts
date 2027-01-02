// Text comes in lumps, a few times a second. It is shown evenly instead, a little behind.

/** The longest that something is held back, in milliseconds, and the shortest. */
const LONGEST = 280;
const SHORTEST = 80;
/** How much longer than from one lump to the next it takes to show one, as the next may be late. */
const SPARE = 1.25;
/** What comes after so long a pause is shown at once: it may be all that was said while nobody saw the page. */
const LONG_PAUSE = 30_000;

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
      // An answer may also begin again.
      if (next < length || now - cameAt > LONG_PAUSE) {
        cameAt = now;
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

/** A word that is longer is not waited for, as in languages that write no ends of them. */
const LONGEST_WORD = 24;
/** Where the last word ends that is whole by then, without the room after it: that comes with the next one. */
function endOfWord(text: string, length: number): number {
  const isRoom = (at: number) => /\s/.test(text[at] ?? "");
  let end = length;
  while (end > 0 && !isRoom(end)) {
    end -= 1;
    if (length - end > LONGEST_WORD) {
      return length;
    }
  }
  while (end > 0 && isRoom(end - 1)) {
    end -= 1;
  }
  return end;
}
/** So long the end of a text waits for the rest of its last word, in milliseconds: nothing more may come for a while. */
const WAITS = 200;

/** Of a text that is shown up to a letter, how much there is of it in whole words. */
export function makeWords(first: number) {
  let shown = first;
  /** `waited` is for how long nothing more has come. */
  return (text: string, length: number, waited: number): number => {
    const isAll = length >= text.length && waited >= WAITS;
    shown = isAll ? text.length : Math.max(endOfWord(text, length), Math.min(shown, length));
    return shown;
  };
}

/** So long a word is on its way to light, in milliseconds. `prose.css` has the same. */
export const COMES = 450;
/** What has come is told in lots of so many letters: with each one the end of the text is read again. */
const LOT = 48;
/** So many letters are on their way at most: each word takes some of every frame, and of a fast answer nobody reads it. */
const MOST = 320;

interface Coming {
  /** Tells how much of the text is on the page by now. */
  readonly showed: (length: number, now: number) => void;
  /** How much of it has been there for so long that nothing of it still comes. */
  readonly cameAt: (now: number) => number;
}

/** Of a text that grows, up to where it is new. What is there at first is not. */
export function makeComing(first: number): Coming {
  let shown = first;
  let came = first;
  let steps: ReadonlyArray<{ readonly length: number; readonly at: number }> = [];
  return {
    showed: (length, now) => {
      if (length < shown) {
        // An answer may begin again.
        came = Math.min(came, length);
        steps = [];
      } else if (length > shown) {
        steps = [...steps, { length, at: now }];
      }
      shown = length;
    },
    cameAt: (now) => {
      const over = steps.filter(({ at }) => at + COMES <= now);
      const { length } = over.at(-1) ?? { length: came };
      if (length - came >= LOT || length === shown) {
        came = length;
        steps = steps.slice(over.length);
      }
      return Math.max(came, shown - MOST);
    },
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
export function makeSteps(least = STEP): Steps {
  let last = -Infinity;
  let usual = 0;
  return {
    isDue: (now) => now - last >= Math.min(LONGEST_STEP, Math.max(least, usual / SHARE)),
    took: (at, milliseconds) => {
      last = at;
      // One that took long by chance is not to hold up the next ones.
      usual += (milliseconds - usual) * 0.3;
    },
  };
}
