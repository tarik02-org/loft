import { expect, it } from "vite-plus/test";

import { fitsOutliving } from "#/connection/outliving.ts";

it("knows what a browser takes along from a page that goes, in bytes and not in letters", () => {
  expect(fitsOutliving({ text: "x".repeat(50_000) })).toBe(true);
  expect(fitsOutliving({ text: "x".repeat(70_000) })).toBe(false);
  // Each of these takes two bytes.
  expect(fitsOutliving({ text: "ї".repeat(50_000) })).toBe(false);
});
