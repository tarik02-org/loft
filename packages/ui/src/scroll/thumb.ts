// Where the thumb of a scrollbar is on its track, and where one has scrolled to who drags it there. All in pixels.

/** Along one direction. */
export interface Scrolled {
  /** How much of it is in sight, of how much there is. */
  readonly shown: number;
  readonly whole: number;
  readonly at: number;
}

/** Shorter than this, nobody gets hold of it. */
const LEAST = 28;

const between = (value: number, least: number, most: number) => Math.min(Math.max(value, least), Math.max(least, most));

/** Nothing where all is in sight, or where the track has no room to go up and down. */
export function thumbOn(track: number, { shown, whole, at }: Scrolled) {
  const hidden = whole - shown;
  const length = Math.max(LEAST, (track * shown) / whole);
  // What browsers round may be a pixel more than there is.
  if (hidden <= 1 || length >= track) {
    return undefined;
  }
  return { start: (between(at, 0, hidden) / hidden) * (track - length), length };
}

/** To where the start of the thumb has come. */
export function scrolledBy(start: number, track: number, { shown, whole }: Omit<Scrolled, "at">): number {
  const room = track - Math.max(LEAST, (track * shown) / whole);
  return room <= 0 ? 0 : between(start / room, 0, 1) * (whole - shown);
}
