/** How wide a pane may be beside what it belongs to. */
interface PaneLimits {
  /** Until a person drags its border. */
  readonly usual: number;
  readonly least: number;
  /** What the pane and the other one have together. */
  readonly room: number;
}

/** Neither the pane that a person did not touch, nor one that they did, leaves too little for the other. */
const USUAL_SHARE = 0.4;
const MOST_SHARE = 0.6;

export const mostOf = ({ least, room }: PaneLimits): number => Math.max(least, Math.floor(room * MOST_SHARE));

/** The width of a pane now. What a person chose is kept by whoever has it, also while there is no room for it. */
export const paneWidth = (chosen: number | null, limits: PaneLimits): number =>
  Math.round(
    Math.min(
      mostOf(limits),
      Math.max(limits.least, chosen ?? Math.min(limits.usual, Math.floor(limits.room * USUAL_SHARE))),
    ),
  );

const STEP = 16;
const LARGE_STEP = 64;

/** Where a key takes the border to; `null` is back to the usual, and nothing is for a key that is not one of its own. */
export function widthByKey(
  { key, shiftKey }: { readonly key: string; readonly shiftKey: boolean },
  now: number,
  side: "start" | "end",
  limits: PaneLimits,
): number | null | undefined {
  const step = shiftKey ? LARGE_STEP : STEP;
  // The border goes with the arrow, so the pane after it gets narrower as it goes on.
  const wider = side === "start" ? "ArrowRight" : "ArrowLeft";
  const narrower = side === "start" ? "ArrowLeft" : "ArrowRight";
  switch (key) {
    case wider:
      return paneWidth(now + step, limits);
    case narrower:
      return paneWidth(now - step, limits);
    case "Home":
      return limits.least;
    case "End":
      return mostOf(limits);
    case "Enter":
      return null;
    default:
      return undefined;
  }
}
