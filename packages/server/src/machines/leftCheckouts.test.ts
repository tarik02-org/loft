import { expect, it } from "@effect/vitest";

import { lastCommitsIn } from "./leftCheckouts.ts";

it("finds the last commits of each branch among all with their parents", () => {
  expect(lastCommitsIn("c b\nb a\nx a\n")).toEqual(["c", "x"]);
  expect(lastCommitsIn("")).toEqual([]);
});
