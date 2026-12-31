import { leftToGlide } from "#/motion/glideRow.ts";

// Where to scroll to so that something is well in sight.

/** How near an edge something is not well in sight, as other things may lie over it. */
const MARGIN = 64;
/** The room above what is brought to the top. */
export const ROOM_ABOVE = 12;
/** So far from the middle, as a part of all that is in sight, something is still as good as there. */
const NEAR_MIDDLE = 0.1;
/** And so far from an edge it is easy to miss. */
const NEAR_EDGE = 0.15;

const pixels = (length: string) => Number.parseFloat(length) || 0;
/** What always lies over the top edge, as the page says it in the way that is there for that. */
export const overTop = (scroller: Element): number => pixels(getComputedStyle(scroller).scrollPaddingTop);

const scrolls = (element: Element) =>
  element.scrollHeight > element.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(element).overflowY);

/** How far to scroll an element so that a part of it is in its middle; nothing when it is well in sight. */
export function topFor(scroller: Element, target: Element | Range): number | undefined {
  const [outer, inner] = [scroller.getBoundingClientRect(), target.getBoundingClientRect()];
  const top = inner.top - outer.top - scroller.clientTop;
  const margin = Math.min(MARGIN, scroller.clientHeight / 4) + overTop(scroller);
  if (top >= margin && top + Math.min(inner.height, scroller.clientHeight / 2) <= scroller.clientHeight - margin) {
    return undefined;
  }
  // What is higher than there is room for is shown from its beginning.
  return scroller.scrollTop + top - Math.max(margin, (scroller.clientHeight - inner.height) / 2);
}

/** The boxes between a scroller and something in it that scroll by themselves and do not show it well, with how far to. */
function boxesBetween(scroller: Element, target: Element | Range) {
  const boxes: Array<readonly [box: Element, top: number]> = [];
  const start = target instanceof Range ? target.startContainer.parentElement : target.parentElement;
  for (let box = start; box !== null && box !== scroller; box = box.parentElement) {
    const top = scrolls(box) ? topFor(box, target) : undefined;
    if (top !== undefined) {
      boxes.push([box, top]);
    }
  }
  return boxes;
}
/** Scrolls all that is between a scroller and something in it. */
export function showWithin(scroller: Element, target: Element | Range): void {
  for (const [box, top] of boxesBetween(scroller, target)) {
    box.scrollTop = top;
  }
}

/** The whole of something, or the line where it ends, as for what is to come below it. */
export type Part = "all" | "end";
/** Where that is on the page once it has stopped moving. */
export function placeOnPage(target: Element, part: Part): { readonly top: number; readonly bottom: number } {
  const { top, bottom } = target.getBoundingClientRect();
  const left = leftToGlide(target);
  return { top: (part === "end" ? bottom : top) - left, bottom: bottom - left };
}

/** What is in sight of a scroller, without what always lies over its edges. */
export function sightOf(scroller: Element): { readonly top: number; readonly bottom: number } {
  const { top, bottom } = scroller.getBoundingClientRect();
  const { scrollPaddingTop, scrollPaddingBottom } = getComputedStyle(scroller);
  return { top: top + pixels(scrollPaddingTop), bottom: bottom - pixels(scrollPaddingBottom) };
}

/** How far a scroller has to go for that to be in the middle of what is in sight; 0 where it is near, or can't be nearer. */
export function toMiddle(scroller: Element, target: Element, part: Part = "all"): number {
  const { top: from, bottom: to } = sightOf(scroller);
  const { top, bottom } = placeOnPage(target, part);
  // What is higher than there is room for is shown from its beginning.
  const isHigh = bottom - top > to - from - 2 * ROOM_ABOVE;
  const off = isHigh ? top - from - ROOM_ABOVE : (top + bottom - from - to) / 2;
  if (Math.abs(off) < (to - from) * NEAR_MIDDLE) {
    return 0;
  }
  const most = scroller.scrollHeight - scroller.clientHeight;
  const [least, last] = getComputedStyle(scroller).flexDirection === "column-reverse" ? [-most, 0] : [0, most];
  const by = Math.min(Math.max(off, least - scroller.scrollTop), last - scroller.scrollTop);
  return Math.abs(by) < 1 ? 0 : by;
}
/** Whether it is so well in sight that nobody has to look for it, also in the boxes between them. */
export function isWellInSight(scroller: Element, target: Element): boolean {
  const { top: from, bottom: to } = sightOf(scroller);
  const { top, bottom } = placeOnPage(target, "all");
  const [margin, most] = [(to - from) * NEAR_EDGE, (to - from) / 2];
  return (
    top >= from + margin &&
    top + Math.min(bottom - top, most) <= to - margin &&
    boxesBetween(scroller, target).length === 0
  );
}
/** Whether it is there already, also in the boxes between them. */
export const isInMiddle = (scroller: Element, target: Element, part: Part = "all"): boolean =>
  toMiddle(scroller, target, part) === 0 && boxesBetween(scroller, target).length === 0;
