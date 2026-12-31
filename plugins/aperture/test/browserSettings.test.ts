import { expect, it } from "vite-plus/test";

import { sizeIn, sleepsIn, tabSizeIn, timeName } from "../src/browserSettings.ts";

it("reads a size however it is written, and none that no page can have", () => {
  const size = { width: 1600, height: 1000 };
  expect(["1600x1000", "1600 × 1000", " 1600X1000 ", "1600*1000"].map(sizeIn)).toEqual([size, size, size, size]);
  expect(["usual", "1600", "1600x", "-5x900", "499x900", "900x63", "1600x5000", 1600, undefined].map(sizeIn)).toEqual(
    Array.from({ length: 9 }, () => undefined),
  );
});

it("asks for nothing where all is as Aperture has it", () => {
  expect(tabSizeIn(undefined, undefined)).toBeUndefined();
  expect(tabSizeIn("usual", 1)).toBeUndefined();
  expect(tabSizeIn("1440x900", 1)).toEqual({ width: 1440, height: 900 });
  expect(tabSizeIn("usual", 2)).toEqual({ scale: 2 });
  expect([undefined, "usual", 15, "never"].map(sleepsIn)).toEqual([undefined, undefined, 900, null]);
});

it("says times in the largest unit that they are whole in", () => {
  expect([300, 3600, 5400, 14_400, 86_400, 45].map(timeName)).toEqual([
    "5 minutes",
    "1 hour",
    "90 minutes",
    "4 hours",
    "1 day",
    "45 seconds",
  ]);
});
