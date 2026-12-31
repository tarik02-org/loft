// Where the card stands that comes as somebody points at something. What one is about to press in it never moves: all
// facts come below that, or above it where there is no room.

const GAP = 8;
/** Between the card and what it is about. */
export const BESIDE = 6;

type Box = Pick<DOMRect, "left" | "right" | "top" | "bottom">;

export interface CardSizes {
  readonly width: number;
  /** Without all the facts. */
  readonly height: number;
  /** Of these, also while they are folded. */
  readonly facts: number;
}

interface CardPlace {
  readonly left: number;
  /** Of its upper edge, or of the lower one if it grows upwards. */
  readonly edge: number;
  readonly isUp: boolean;
}

/** Nothing where there is no room for it. `list` is what the thing is in a row of; else the card comes below it. */
export function placeOf(
  thing: Box,
  list: Box | undefined,
  { width, height, facts }: CardSizes,
  page: { readonly width: number; readonly height: number },
): CardPlace | undefined {
  if (list === undefined) {
    const isUp = thing.bottom + BESIDE + height + facts > page.height - GAP && thing.top - BESIDE - height > GAP;
    return {
      left: Math.max(GAP, Math.min(thing.left, page.width - width - GAP)),
      edge: isUp ? thing.top - BESIDE : thing.bottom + BESIDE,
      isUp,
    };
  }
  const left = [list.right + BESIDE, list.left - BESIDE - width].find(
    (one) => one >= GAP && one + width <= page.width - GAP,
  );
  if (left === undefined) {
    return undefined;
  }
  const top = Math.max(GAP, Math.min(thing.top - 1, page.height - height - GAP));
  const isUp = top + height + facts > page.height - GAP;
  return { left, edge: isUp ? top + height : top, isUp };
}
