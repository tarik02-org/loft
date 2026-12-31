import { expect, it } from "vite-plus/test";

import { BrowserId } from "../src/Browser.ts";
import { seated } from "../src/client/seating.ts";
import type { Seat } from "../src/client/seating.ts";

const [ONE, OTHER] = [BrowserId.make("one"), BrowserId.make("other")];
const tab = (number: number, id = ONE) => ({ id, tab: number });

/** Goes through what is in sight, one after the other. */
function go(...steps: ReadonlyArray<ReadonlyArray<ReturnType<typeof tab>>>) {
  let key = 0;
  return steps.reduce<ReadonlyArray<Seat>>((seats, inSight) => seated(seats, inSight, () => (key += 1)), []);
}

it("goes from tab to tab of a browser with one connection", () => {
  expect(go([tab(1)], [tab(2)], [tab(3)])).toEqual([{ ...tab(3), key: 1, isFree: false }]);
  // Also if the first tab is out of sight a while before the next one comes up.
  expect(go([tab(1)], [], [tab(2)])).toEqual([{ ...tab(2), key: 1, isFree: false }]);
});

it("has another connection only for tabs that are in sight together, and for another browser", () => {
  expect(go([tab(1)], [tab(1), tab(2)]).map((seat) => [seat.key, seat.tab])).toEqual([
    [1, 1],
    [2, 2],
  ]);
  expect(go([tab(1)], [tab(1, OTHER)]).map((seat) => [seat.key, seat.id])).toEqual([
    [1, ONE],
    [2, OTHER],
  ]);
});

it("leaves all as they are for who comes back", () => {
  const left = go([tab(1), tab(2), tab(1, OTHER)], []);
  expect(left.map(({ isFree }) => isFree)).toEqual([true, true, true]);
  expect(go([tab(1), tab(2), tab(1, OTHER)], [], [tab(2), tab(1)]).map((seat) => [seat.key, seat.isFree])).toEqual([
    [1, false],
    [2, false],
    [3, true],
  ]);
});
