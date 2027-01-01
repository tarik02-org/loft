import { expect, it } from "vite-plus/test";

import { loadedFrom, patchOfEdits } from "./patch.ts";

it("shows a write followed by edits as separate changes, even when they replace each other", () => {
  const patch = patchOfEdits([
    { before: "", after: "ebb\n" },
    { before: "ebb", after: "flow" },
    { before: "flow", after: "slack" },
  ]);
  const { diff } = loadedFrom({ path: "tides.txt", from: null, kind: "Modified", added: 3, removed: 2 }, patch);
  expect(diff.hunks.map(({ additionLines, deletionLines }) => [additionLines, deletionLines])).toEqual([
    [1, 0],
    [1, 1],
    [1, 1],
  ]);
  expect(diff.additionLines.join("")).toBe("ebb\nflow\nslack\n");
  expect(diff.deletionLines.join("")).toBe("ebb\nflow\n");
});
