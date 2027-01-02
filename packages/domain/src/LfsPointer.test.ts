import { expect, it } from "vite-plus/test";

import * as LfsPointer from "./LfsPointer.ts";

const VERSION = "version https://git-lfs.github.com/spec/v1";
const ONE = "1".repeat(64);
const TWO = "2".repeat(64);

const added = (...lines: ReadonlyArray<string>) => `@@ -0,0 +1 @@\n${lines.map((line) => `+${line}`).join("\n")}\n`;

it("reads which contents a patch leads to, of files that are changed, added and deleted", () => {
  const changed = `diff --git a/a.png b/a.png\n@@ -1,3 +1,3 @@\n ${VERSION}\n-oid sha256:${ONE}\n-size 12\n+oid sha256:${TWO}\n+size 345\n`;
  const all = (sign: string) => `@@ -0,0 +1,3 @@\n${sign}${VERSION}\n${sign}oid sha256:${ONE}\n${sign}size 12`;

  expect(LfsPointer.inPatch(changed)).toEqual({ before: { oid: ONE, size: 12 }, now: { oid: TWO, size: 345 } });
  expect(LfsPointer.inPatch(all("+"))).toEqual({ now: { oid: ONE, size: 12 } });
  expect(LfsPointer.inPatch(all("-"))).toEqual({ before: { oid: ONE, size: 12 } });
});

it("takes nothing for a pointer that has anything else in it, which somebody has to see", () => {
  const pointer = [VERSION, `oid sha256:${ONE}`, "size 12"];

  expect(LfsPointer.inPatch(added(...pointer, "rm -rf /"))).toBeUndefined();
  expect(LfsPointer.inPatch(`${added(...pointer)}@@ -9 +9 @@\n+more\n`)).toBeUndefined();
  // It was a text before.
  expect(LfsPointer.inPatch(`${added(...pointer)}-const a = 1;\n`)).toBeUndefined();
  expect(LfsPointer.inPatch("")).toBeUndefined();
});
