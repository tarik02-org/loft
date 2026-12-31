import { expect, it } from "vite-plus/test";

import { followLines, lineAtTop } from "../src/dock/linesAtTop.ts";

it("tells the first whole line of a tab that is scrolled, for as long as its lines are there", () => {
  expect(lineAtTop("tide.ts")).toBe(1);
  let atTop = 1;
  const leave = followLines("tide.ts", () => atTop);
  expect(lineAtTop("tide.ts")).toBe(1);
  // The upper part of line 15 is out of sight.
  atTop = 15.6;
  expect(lineAtTop("tide.ts")).toBe(16);
  leave();
  expect(lineAtTop("tide.ts")).toBe(1);
});
