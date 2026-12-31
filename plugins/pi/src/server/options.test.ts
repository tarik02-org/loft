import { ModelId } from "@loft/domain/Model";
import { expect, it } from "vite-plus/test";

import { compactionOf } from "./options.ts";

/** Where Pi begins to sum up, and from where on the agent waits for it. */
const seen = (compactAt: number, window: number, longestInput: number | null = null) => {
  const model = { id: ModelId.make("a/b"), window, longestInput, longestAnswer: null, price: null };
  const { window: size, compaction } = compactionOf({ compactAt, model }, {});
  const waits = size - (compaction.reserveTokens ?? 0);
  return [waits - (compaction.backgroundTokens ?? 0), waits];
};

it("begins where Loft says, and has the agent wait before tokens cost more", () => {
  // Four fifths of 100,000 and of 272,000, from which on Haiku and GPT cost more.
  expect(seen(80_000, 1_000_000)).toEqual([80_000, 90_000]);
  expect(seen(217_600, 1_050_000, 922_000)).toEqual([217_600, 244_800]);
});

it("has the agent wait before the model takes no more", () => {
  expect(seen(875_900, 1_050_000, 922_000)).toEqual([875_900, 908_668]);
  expect(seen(910_000, 1_050_000, 922_000)[1]).toBeLessThan(922_000);
});
