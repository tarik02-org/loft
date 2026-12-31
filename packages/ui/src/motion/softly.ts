// How what comes and goes by itself moves, as an agent writes: nobody has pressed anything and waits for it, and somebody
// may read right beside it. All of it takes the same time, so that what comes and what goes at once are one motion.

/** How soon it gets there, by a second: after a third of one, nine tenths of the way are behind it. */
const SOFTNESS = 12;
/** In milliseconds. By then less than a hundredth of the way is left. */
const LASTS = 600;
const STEPS = 30;

/** Of the whole way, the part that is behind it after some seconds, where it begins at a speed in ways a second. */
const partAt = (seconds: number, speed: number) =>
  1 - (1 + (SOFTNESS - speed) * seconds) * Math.exp(-SOFTNESS * seconds);
const speedAt = (seconds: number, speed: number) =>
  (speed + SOFTNESS * (SOFTNESS - speed) * seconds) * Math.exp(-SOFTNESS * seconds);

export interface Softly {
  readonly duration: number;
  readonly easing: string;
  /** How fast it goes after so many milliseconds, in pixels a second. */
  readonly speedAt: (milliseconds: number) => number;
}

/** Goes so many pixels, up or down. It begins as fast as it goes already, and never goes too far. */
export function softly(way: number, speed = 0): Softly {
  const first = way === 0 ? 0 : Math.min(SOFTNESS, Math.max(0, speed / way));
  const parts = Array.from({ length: STEPS }, (_, step) => partAt((step * LASTS) / STEPS / 1000, first).toFixed(4));
  return {
    duration: LASTS,
    easing: `linear(${parts.join(", ")}, 1)`,
    speedAt: (milliseconds) => (milliseconds >= LASTS ? 0 : way * speedAt(milliseconds / 1000, first)),
  };
}
