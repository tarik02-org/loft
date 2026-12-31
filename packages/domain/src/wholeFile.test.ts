import { expect, it } from "@effect/vitest";
import { hydratePartialDiff, processFile } from "@pierre/diffs";
import * as Schema from "effect/Schema";

import { hunksOf } from "./commentedLines.ts";
import { loadedWith } from "./patch.ts";
import type { ChangedFile } from "./Repository.ts";
import { sidesOf, textInPatch } from "./wholeFile.ts";

const FILE: ChangedFile = { path: "a.ts", from: null, kind: "Modified", added: null, removed: null };
const diffOf = (text: string) => loadedWith(processFile)(FILE, { text, isTooLong: false }).diff;

const Line = Schema.Struct({
  is: Schema.Literals(["same", "same", "same", "same", "removed", "added"]),
  text: Schema.Literals(["one", "two", "", "  three", "f\u200Bour", "a\rb"]),
});
const File = Schema.Struct({
  lines: Schema.Array(Line),
  around: Schema.Literals([0, 1, 3]),
  end: Schema.Literals(["\n", "\r\n"]),
  hasLastEnd: Schema.Boolean,
});

const isIn = (side: "removed" | "added") => (line: typeof Line.Type) => line.is === "same" || line.is === side;
/** Both sides, and the patch as git writes it, with so many lines around what has changed. */
function changed({ lines, around, end, hasLastEnd }: typeof File.Type) {
  const textOf = (side: "removed" | "added") => {
    const all = lines.filter(isIn(side)).map(({ text }) => text + end);
    return all.join("").slice(0, hasLastEnd || all.length === 0 ? undefined : -end.length);
  };
  const isLast = (index: number, side: "removed" | "added") => !hasLastEnd && !lines.slice(index + 1).some(isIn(side));
  const isShown = lines.map((_, index) =>
    lines.slice(Math.max(0, index - around), index + around + 1).some(({ is }) => is !== "same"),
  );
  const patch = ["diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n"];
  for (let index = 0; index < lines.length; index += 1) {
    if (isShown[index] === true && isShown[index - 1] !== true) {
      const after = isShown.indexOf(false, index);
      const hunk = lines.slice(index, after === -1 ? undefined : after);
      const place = (side: "removed" | "added") => {
        const [before, count] = [lines.slice(0, index).filter(isIn(side)).length, hunk.filter(isIn(side)).length];
        return `${count === 0 ? before : before + 1},${count}`;
      };
      patch.push(`@@ -${place("removed")} +${place("added")} @@\n`);
      for (const [offset, { is, text }] of hunk.entries()) {
        const isEnd = is === "same" ? isLast(index + offset, "added") : isLast(index + offset, is);
        const sign = { same: " ", removed: "-", added: "+" }[is];
        patch.push(isEnd ? `${sign}${text}\n\\ No newline at end of file\n` : `${sign}${text}${end}`);
      }
    }
  }
  return { before: textOf("removed"), now: textOf("added"), patch: patch.join(""), isShown };
}
/** The last line may have no end only where it is that of both sides, and there is something in it. */
const canBe = ({ lines, hasLastEnd }: typeof File.Type) =>
  hasLastEnd || (lines.at(-1)?.is === "same" && lines.at(-1)?.text !== "");

const bare = (text: string) => textInPatch(text).split(/\r?\n/);

it.prop("knows a file as it was by what it is now and its changes, and the view takes both", [File], ([file]) => {
  const { before, now, patch } = changed(file);
  if (!canBe(file) || !patch.includes("@@")) {
    return;
  }
  const diff = diffOf(patch);
  const sides = sidesOf(diff, textInPatch(now));
  expect(sides).toEqual({ before: textInPatch(before), now: textInPatch(now) });
  const whole = hydratePartialDiff("clone", diff, {
    oldFile: { name: "a.ts", contents: sides?.before ?? "" },
    newFile: { name: "a.ts", contents: sides?.now ?? "" },
  });
  const lines = hunksOf(whole).flat();
  const side = (which: "old" | "new") => lines.filter((line) => line[which] !== null);
  expect(side("new").map(({ text }) => text)).toEqual(bare(now).slice(0, side("new").length));
  expect(side("new").map((line) => line.new)).toEqual(side("new").map((_, index) => index + 1));
  expect(side("old").map((line) => line.old)).toEqual(side("old").map((_, index) => index + 1));
  expect(side("old")).toHaveLength(file.lines.filter(({ is }) => is !== "added").length);
});

const PATCH = "diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -3,3 +3,3 @@\n c\n-d\n+D\n e\n";
it("takes no file that is another one than the changes are of", () => {
  const diff = diffOf(PATCH);
  expect(sidesOf(diff, "a\nb\nc\nD\ne\nf\n")).toEqual({ before: "a\nb\nc\nd\ne\nf\n", now: "a\nb\nc\nD\ne\nf\n" });
  expect(sidesOf(diff, "a\nb\nc\nd\ne\nf\n")).toBeUndefined();
  expect(sidesOf(diff, "a\nb\nnew\nc\nD\ne\n")).toBeUndefined();
  expect(sidesOf(diff, "a\nb\nc\nD\n")).toBeUndefined();
  expect(sidesOf(diff, "")).toBeUndefined();
});

it("sees by what the file was that something has changed elsewhere in it since", () => {
  const diff = diffOf(PATCH);
  const now = "a\nb\nc\nD\ne\nf\ng";
  expect(sidesOf(diff, now, "a\nb\nc\nd\ne\nf\ng\r\n")).toBeDefined();
  expect(sidesOf(diff, now, "a\nb\nc\nd\ne\nold\ng")).toBeUndefined();
  expect(sidesOf(diff, now, "a\nb\nc\nd\ne\nf\n")).toBeUndefined();
});

it("reads signs that nobody sees as a patch has them, also at the ends of a file", () => {
  const patch = "diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -1,2 +1,2 @@\n \uFEFFone\n-two\n+2\n";
  expect(sidesOf(diffOf(patch), textInPatch("\uFEFFone\n2\nend\r"))?.before).toBe("⟨U+FEFF⟩one\ntwo\nend\r");
});
