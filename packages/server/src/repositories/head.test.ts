import { expect, it } from "vite-plus/test";

import { headIn } from "./head.ts";

const status = (...lines: ReadonlyArray<string>) => `${lines.join("\n")}\n`;

it("reads the branch, the last commit and how much is not committed", () => {
  const printed = status(
    "# branch.oid 1f2e3d4c",
    "# branch.head fix-login",
    "# branch.upstream origin/fix-login",
    "# branch.ab +1 -0",
    "1 .M N... 100644 100644 100644 aaa aaa src/a.ts",
    "2 R. N... 100644 100644 100644 bbb bbb R100 src/new.ts\tsrc/old.ts",
    "? notes/",
  );
  expect(headIn(printed, "1f2e3d4 1767016980 fix: one signs in again (#12)\n")).toEqual({
    branch: "fix-login",
    commit: { id: "1f2e3d4", subject: "fix: one signs in again (#12)", at: 1_767_016_980_000 },
    uncommitted: 3,
  });
});

it("reads one without a branch, and one without a commit", () => {
  expect(headIn(status("# branch.oid 1f2e3d4c", "# branch.head (detached)"), "1f2e3d4 1767016980 \n")).toEqual({
    branch: null,
    commit: { id: "1f2e3d4", subject: "", at: 1_767_016_980_000 },
    uncommitted: 0,
  });
  expect(headIn(status("# branch.oid (initial)", "# branch.head main", "? a.txt"), "")).toEqual({
    branch: "main",
    commit: null,
    uncommitted: 1,
  });
});
