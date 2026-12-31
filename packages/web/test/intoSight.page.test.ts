import { afterEach, expect, it } from "vite-plus/test";

import { isInMiddle, toMiddle } from "@loft/ui/intoSight";

/** A scroller that is 400 high at the top of the page, of which so much lies under other things, with 1000 in it. */
function scrollerWith({ scrolled, under }: { readonly scrolled: number; readonly under: readonly [number, number] }) {
  const scroller = document.createElement("div");
  scroller.style.scrollPaddingTop = `${under[0]}px`;
  scroller.style.scrollPaddingBottom = `${under[1]}px`;
  scroller.getBoundingClientRect = () => new DOMRect(0, 0, 300, 400);
  Object.defineProperties(scroller, { scrollHeight: { value: 1000 }, clientHeight: { value: 400 } });
  scroller.scrollTop = scrolled;
  document.body.append(scroller);
  return (top: number, height: number) => {
    const row = document.createElement("div");
    row.getBoundingClientRect = () => new DOMRect(0, top - scroller.scrollTop, 300, height);
    scroller.append(row);
    return { scroller, row };
  };
}
afterEach(() => {
  document.body.replaceChildren();
});

it("brings something to the middle of what nothing lies over, as far as there is anything to scroll", () => {
  const rowAt = scrollerWith({ scrolled: 100, under: [50, 150] });
  const by = (top: number, height = 20) => {
    const { scroller, row } = rowAt(top, height);
    return toMiddle(scroller, row);
  };
  // The middle is at 150.
  expect(by(500)).toBe(260);
  expect(by(0)).toBe(-100);
  expect(by(980)).toBe(500);
  // What is higher than that is shown from its beginning.
  expect(by(500, 600)).toBe(338);
});

it("leaves what is near the middle, and takes the end of a row for what comes below it", () => {
  const { scroller, row } = scrollerWith({ scrolled: 100, under: [0, 0] })(280, 40);
  expect(isInMiddle(scroller, row)).toBe(true);
  const high = scrollerWith({ scrolled: 100, under: [0, 0] })(120, 300);
  expect(toMiddle(high.scroller, high.row, "end")).toBe(120);
});
