import { expect, it } from "vite-plus/test";

import { startsOf } from "../src/components/dock/tabSteps.ts";
import type { Stood } from "../src/components/dock/tabSteps.ts";

/** A strip as it stands with these widths and rooms: where each tab begins and how wide it is, and where the "+" is. */
function standing(...asked: Parameters<typeof startsOf>) {
  let end = -asked[1].scrolled;
  const places = startsOf(...asked).map(({ width, before, behind }) => {
    const left = end + before;
    end = left + width + behind;
    return { left, width };
  });
  return { places, end };
}
const at = (left: number, width: number): Stood => ({ left, width });

it("begins where all stood as the middle one goes, with its room free", () => {
  const left = [at(0, 90), at(190, 110)];
  expect(standing(left, { end: 300, scrolled: 0 })).toEqual({ places: left, end: 300 });
});

it("begins so as the first or the last goes, with the “+” behind them", () => {
  expect(standing([at(100, 80)], { end: 180, scrolled: 0 })).toEqual({ places: [at(100, 80)], end: 180 });
  expect(standing([at(0, 100)], { end: 180, scrolled: 0 })).toEqual({ places: [at(0, 100)], end: 180 });
});

it("gives a new one no room yet, between two and behind the last", () => {
  expect(standing([at(0, 100), undefined, at(100, 80)], { end: 180, scrolled: 0 })).toEqual({
    places: [at(0, 100), at(100, 0), at(100, 80)],
    end: 180,
  });
  expect(standing([at(0, 100), undefined], { end: 100, scrolled: 0 })).toEqual({
    places: [at(0, 100), at(100, 0)],
    end: 100,
  });
});

it("begins where they were seen in a strip that is scrolled, though it is so by another length now", () => {
  const seen = [at(-60, 100), at(140, 100)];
  // It was cut off at 200, and has nothing more to scroll now.
  expect(standing(seen, { end: 200, scrolled: 0 }).places).toEqual(seen);
  expect(standing(seen, { end: 200, scrolled: 25 }).places).toEqual(seen);
});
