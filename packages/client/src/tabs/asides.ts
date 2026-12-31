import type { Area } from "#/tabs/placement.ts";

// What is beside the conversations can be hidden as a whole, and comes back as it was. Each has a button for that, in
// the strip that `cornerOf` in `room.ts` finds.

export type Aside = Exclude<Area, "main">;

export interface PartOfScreen {
  readonly area: Area;
  readonly isInSight: boolean;
  /** Whether an agent has opened something there that nobody has looked at. */
  readonly isMarked: boolean;
}

/**
 * How an aside does, and so what its button does.
 * - `none`: nothing is there. The button opens what is usual there.
 * - `shown`: it hides it.
 * - `alone`: nothing else could be in sight instead, so it stays.
 * - `hidden`: it shows it.
 * - `waiting`: the same, and something there is new.
 */
export type AsideState = "none" | "shown" | "alone" | "hidden" | "waiting";

export function asideOf(parts: ReadonlyArray<PartOfScreen>, aside: Aside, hidden: ReadonlySet<Area>): AsideState {
  const here = parts.filter(({ area }) => area === aside);
  if (here.length === 0) {
    return "none";
  }
  if (here.some(({ isInSight }) => isInSight)) {
    return parts.some(({ area }) => area !== aside && !hidden.has(area)) ? "shown" : "alone";
  }
  return here.some(({ isMarked }) => isMarked) ? "waiting" : "hidden";
}

const NONE: ReadonlySet<Aside> = new Set();

/** Those that stay hidden with these areas on the screen: what is there, and only beside something else. */
export const stillHidden = (hidden: ReadonlySet<Aside>, areas: ReadonlyArray<Area>): ReadonlySet<Aside> =>
  areas.some((area) => area === "main" || !hidden.has(area))
    ? new Set([...hidden].filter((aside) => areas.includes(aside)))
    : NONE;
