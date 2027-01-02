import { processFile } from "@pierre/diffs";
import type { ChangedFile } from "./Repository.ts";
import { expect, it } from "vite-plus/test";

import { foldersOf, linesOf } from "./changes.ts";
import { loadedWith } from "./patch.ts";

const loadedFrom = loadedWith(processFile);

const file = (more: Partial<ChangedFile> = {}): ChangedFile => ({
  path: "src/a.ts",
  from: null,
  kind: "Modified",
  added: 1,
  removed: 1,
  ...more,
});
const patch = (text: string) => ({ text, isTooLong: false });
const UNTRACKED = [
  "diff --git a/notes.txt b/notes.txt",
  "new file mode 100644",
  "index 0000000..1",
  "--- /dev/null",
  "+++ b/notes.txt",
  "@@ -0,0 +1,2 @@",
  "+one",
  "+tw\u200Bo",
  "",
].join("\n");

it("counts the lines of a file that git does not count", () => {
  const untracked = file({ path: "notes.txt", kind: "Untracked", added: null, removed: null });
  const loaded = loadedFrom(untracked, patch(UNTRACKED));
  expect(linesOf(untracked, undefined)).toBeUndefined();
  expect(linesOf(untracked, loaded)).toEqual({ added: 2, removed: 0 });
  expect(loaded.diff).toMatchObject({ name: "notes.txt", type: "new" });
  expect(loaded.diff.additionLines.join("")).toContain("tw⟨U+200B⟩o");
});

it("counts no lines of a picture, and of a file that has only another name", () => {
  const picture = file({ path: "map.png", added: 0, removed: 0 });
  expect(
    linesOf(picture, loadedFrom(picture, patch("diff --git a/x b/x\nBinary files a/x and b/x differ\n"))),
  ).toBeUndefined();
  const renamed = file({ kind: "Renamed", from: "src/b.ts", added: 0, removed: 0 });
  expect(linesOf(renamed, loadedFrom(renamed, patch("")))).toBeUndefined();
});

it("says why there is nothing to see of a file", () => {
  const remark = (text: string, more?: Partial<ChangedFile>) => loadedFrom(file(more), patch(text)).remark;
  expect(remark("diff --git a/x b/x\nindex 1..2\nBinary files a/x and b/x differ\n")).toBe("Not text");
  expect(remark("diff --git a/x b/x\nold mode 100644\nnew mode 100755\n")).toBeUndefined();
  expect(remark("diff --git a/o b/n\nsimilarity index 100%\n", { kind: "Renamed", from: "o" })).toBeUndefined();
  expect(remark("diff --git a/x b/x\nnew file mode 100644\n", { kind: "Added" })).toBe("Empty");
  expect(loadedFrom(file(), { text: "", isTooLong: true }).remark).toBe("Too long to show");

  const pointer = `version https://git-lfs.github.com/spec/v1\n+oid sha256:${"1".repeat(64)}\n+size 2048\n`;
  const stored = loadedFrom(file(), patch(`--- /dev/null\n+++ b/x\n@@ -0,0 +1,3 @@\n+${pointer}`));
  expect(stored).toMatchObject({ remark: "Git LFS, 2.0 KB", isBinary: true, diff: { hunks: [] } });
});

it("names the folders of files, each once", () => {
  expect(foldersOf(["a/b/c.ts", "a/d.ts", "e.ts"])).toEqual(["a/", "a/b/"]);
});
