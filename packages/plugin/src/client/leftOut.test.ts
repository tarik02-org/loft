import { expect, it } from "vite-plus/test";

import { leftOutOf } from "./leftOut.ts";

const fileOf = (path: string, added: number | null, folds?: "generated" | "vendored" | "noDiff") => ({
  path,
  from: null,
  kind: "Modified" as const,
  added,
  removed: added === null ? null : 0,
  ...(folds === undefined ? {} : { folds }),
});
const NONE = new Map();

it("counts what is left out, and says so where less than a tenth is shown", () => {
  const [code, test] = [fileOf("a.ts", 10), fileOf("a.test.ts", 90)];
  const even = leftOutOf({ all: [code, test], shown: [code], folded: [], loaded: NONE });
  expect(even).toEqual({
    hidden: { says: "1 test hidden", lines: { added: 90, removed: 0 } },
    folded: undefined,
    warning: undefined,
  });
  const more = [code, test, fileOf("b.test.ts", 1)];
  expect(leftOutOf({ all: more, shown: [code], folded: [], loaded: NONE }).warning).toBe(
    "Only 10 of 101 changed lines are shown",
  );
  expect(leftOutOf({ all: more, shown: more, folded: [], loaded: NONE }).warning).toBeUndefined();
});

it("names folded files by why they are, if that is one reason, and no lines that nobody counted", () => {
  const [lock, lib, blob] = [
    fileOf("yarn.lock", 5, "generated"),
    fileOf("lib/x.js", 7, "vendored"),
    fileOf("x.bin", null, "noDiff"),
  ];
  const foldedIn = (...folded: ReadonlyArray<typeof lock>) =>
    leftOutOf({ all: folded, shown: folded, folded, loaded: NONE }).folded;
  expect(foldedIn(lock, { ...lock, path: "b.lock" })).toEqual({
    says: "2 generated files folded",
    lines: { added: 10, removed: 0 },
  });
  expect(foldedIn(lock, lib)?.says).toBe("2 files folded");
  expect(foldedIn(blob)).toEqual({ says: "1 file folded", lines: undefined });
});
