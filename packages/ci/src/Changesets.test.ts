import { expect, it } from "@effect/vitest";

import { wrongIn } from "./Changesets.ts";

const VERSIONED = ["@loft/server", "@loft/cli"];
const changeset = (names: string) => `---\n${names}\n---\n\n"@loft/web": patch is a word here.\n`;

it("wants only packages that have a version in a changeset", () => {
  expect(wrongIn("a.md", changeset(`"@loft/server": minor\n'@loft/cli': patch`), VERSIONED)).toEqual([]);
  expect(wrongIn("a.md", changeset(`"@loft/server": patch\n"@loft/web": patch`), VERSIONED)).toEqual([
    "a.md names @loft/web, which has no version. Those have one: @loft/server, @loft/cli",
  ]);
});
