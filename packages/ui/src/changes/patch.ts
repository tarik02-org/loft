import type { Patch } from "@loft/domain/Repository";
import { loadedWith } from "@loft/domain/patch";
import { processFile } from "@pierre/diffs";
import { formatPatch, structuredPatch } from "diff";
import type { StructuredPatchHunk } from "diff";

export const loadedFrom = loadedWith(processFile);

const endLine = (text: string) => (text === "" || text.endsWith("\n") ? text : `${text}\n`);

/** An edit gives no line numbers. Keep fragments apart so a later edit can't cancel a line in another. */
export function patchOfEdits(changes: ReadonlyArray<{ readonly before: string; readonly after: string }>): Patch {
  const hunks: Array<StructuredPatchHunk> = [];
  let oldOffset = 0;
  let newOffset = 0;
  for (const { before, after } of changes) {
    const part = structuredPatch("a/file", "b/file", endLine(before), endLine(after), undefined, undefined, {
      maxEditLength: 2000,
    });
    if (part === undefined) {
      return { text: "", isTooLong: true };
    }
    for (const hunk of part.hunks) {
      hunks.push({ ...hunk, oldStart: oldOffset + hunk.oldStart, newStart: newOffset + hunk.newStart });
    }
    const last = part.hunks.at(-1);
    if (last !== undefined) {
      oldOffset += last.oldStart + last.oldLines;
      newOffset += last.newStart + last.newLines;
    }
  }
  const text = formatPatch({
    isGit: true,
    oldHeader: undefined,
    newHeader: undefined,
    oldFileName: "a/file",
    newFileName: "b/file",
    hunks,
  });
  return { text, isTooLong: false };
}
