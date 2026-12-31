import { expect, it } from "vite-plus/test";

import * as FreeName from "./FreeName.ts";

it.each([
  [[], "notes"],
  [["notes"], "notes-2"],
  [["notes", "notes-2", "notes-4"], "notes-3"],
  [["notes-2"], "notes"],
])("finds a name beside %j", (taken, free) => {
  expect(FreeName.among(new Set(taken), "notes")).toBe(free);
});

it("puts another sign before the number", () => {
  expect(FreeName.among(new Set(["Mine"]), "Mine", " ")).toBe("Mine 2");
});
