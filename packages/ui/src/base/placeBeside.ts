// Where the button stands: beside the end of what is selected, and never over it.

interface Box {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

interface Beside {
  /** The first and the last line of the selection. */
  readonly first: Box;
  readonly last: Box;
  /** The person went from its end to its beginning, so that is where they look. */
  readonly isBackwards: boolean;
  /** A phone has handles below the selection, and a menu of its own above it. */
  readonly isTouch: boolean;
  /** What is in sight of the conversation. */
  readonly within: Box;
  readonly size: { readonly width: number; readonly height: number };
}

const GAP = 6;
const HANDLE = 28;
const MARGIN = 8;

const clamped = (value: number, least: number, most: number) => Math.max(least, Math.min(value, most));

/** Its left upper corner; nothing while no line of the selection is in sight. */
export function placeBeside({
  first,
  last,
  isBackwards,
  isTouch,
  within,
  size,
}: Beside): { readonly x: number; readonly y: number } | undefined {
  if (last.bottom <= within.top || first.top >= within.bottom) {
    return undefined;
  }
  const xOf = (middle: number) =>
    clamped(middle - size.width / 2, within.left + MARGIN, within.right - MARGIN - size.width);
  const below = { x: xOf(last.right), y: last.bottom + (isTouch ? HANDLE : GAP) };
  const above = { x: xOf(first.left), y: first.top - GAP - size.height };
  const fits = ({ y }: { readonly y: number }) => y >= within.top + MARGIN && y + size.height <= within.bottom - MARGIN;
  const sides = isTouch ? [below] : isBackwards ? [above, below] : [below, above];
  // A selection that fills all there is leaves no room beside it.
  const corner = { x: within.right - MARGIN - size.width, y: within.bottom - MARGIN - size.height };
  return sides.find(fits) ?? corner;
}
