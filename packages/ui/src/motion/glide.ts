/** Something on its way to a place, in pixels and pixels a second. */
export interface Glide {
  /** How far it still is. */
  readonly left: number;
  readonly speed: number;
}

export const RESTING: Glide = { left: 0, speed: 0 };

/** How soon it gets there: a line takes its time, and more than that is not waited for. */
const SOONEST = 26;
const softness = (left: number) => Math.min(SOONEST, 14 + left / 20);

/** It heads for so far behind its place, and rests as it gets there. The last pixels would take as long as all others. */
const BEHIND = 2;

/**
 * Where it is after some seconds. It begins and ends softly and never goes too far, and a place that itself moves evenly
 * is followed evenly.
 */
export function glide({ left, speed }: Glide, seconds: number): Glide {
  const soon = softness(left);
  const way = left + BEHIND;
  const push = soon * way - speed;
  const fades = Math.exp(-soon * seconds);
  const next = { left: (way + push * seconds) * fades - BEHIND, speed: (speed + soon * push * seconds) * fades };
  return next.left < 0.5 ? RESTING : next;
}
