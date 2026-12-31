import { expect, it } from "vite-plus/test";

import { priceDraft, priceFrom } from "#/models/providerModels.ts";

const USUAL = { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 };

it("never takes a price that was not said for nothing", () => {
  expect(priceFrom({}, null)).toBeUndefined();
  expect(priceFrom({ input: "3" }, null)).toBe("incomplete");
  // A service without a cache charges what reading costs.
  expect(priceFrom({ input: "3", output: "9" }, null)).toEqual({ input: 3, output: 9, cacheRead: 3, cacheWrite: 3 });
  expect(priceFrom({ output: "0" }, USUAL)).toEqual({ ...USUAL, output: 0 });
  expect(priceFrom(priceDraft(USUAL), null)).toEqual(USUAL);
});
