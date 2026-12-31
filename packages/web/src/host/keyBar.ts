import { LEAST_KEYBOARD } from "@loft/ui/screenKeyboard";

/** From the middle to where the bar ends on each side, and a little more: it is some 350 wide, and no browser says so. */
const HALF_BAR = 200;

/**
 * How far something has to go up to be above the bar that iPadOS lays over the lower end of the page, in the middle, while
 * a field has the focus and a keyboard is attached. All that is known of it is how much of the page is in sight.
 */
export function liftAbove(
  field: Pick<DOMRect, "left" | "right" | "bottom">,
  seen: Pick<VisualViewport, "height" | "offsetTop">,
  page: Pick<Element, "clientWidth" | "clientHeight">,
): number {
  const hidden = page.clientHeight - seen.height;
  const middle = page.clientWidth / 2;
  const isBeside = field.right <= middle - HALF_BAR || field.left >= middle + HALF_BAR;
  return hidden <= 0 || hidden > LEAST_KEYBOARD || isBeside
    ? 0
    : Math.max(0, field.bottom - seen.offsetTop - seen.height);
}
