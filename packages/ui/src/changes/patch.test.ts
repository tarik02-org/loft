import { expect, it } from "vite-plus/test";

import { loadedFrom, patchOfEdits } from "./patch.ts";

it("keeps independent edit fragments apart, even when their text overlaps", () => {
  const patch = patchOfEdits([
    { before: "low", after: "ebb\n" },
    { before: "ebb", after: "flow" },
    { before: "flow", after: "slack" },
  ]);
  const { diff } = loadedFrom({ path: "tides.txt", from: null, kind: "Modified", added: 3, removed: 3 }, patch);
  expect(diff.hunks.map(({ additionLines, deletionLines }) => [additionLines, deletionLines])).toEqual([
    [1, 1],
    [1, 1],
    [1, 1],
  ]);
  expect(diff.additionLines.join("")).toBe("ebb\nflow\nslack\n");
  expect(diff.deletionLines.join("")).toBe("low\nebb\nflow\n");
});
