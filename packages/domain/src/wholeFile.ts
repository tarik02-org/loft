import type { FileDiffMetadata } from "@pierre/diffs";
import * as Equal from "effect/Equal";

import { showHidden } from "./hiddenText.ts";

/** All of a file, before its changes and with them. */
export interface BothSides {
  readonly before: string;
  readonly now: string;
}

const linesOf = (text: string): ReadonlyArray<string> => text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
/** A patch says by itself that the last line has no end, and leaves out what stood there. */
const bare = (line: string | undefined) => line?.replace(/\r?\n?$/, "");

/** A file as its patch has it, where each line has an end. */
export const textInPatch = (text: string): string =>
  text.endsWith("\n") ? showHidden(text) : showHidden(`${text}\n`).slice(0, -1);

/** How many lines there are before a hunk. One without lines stands behind the line that it names. */
export const linesBefore = (start: number, count: number): number => (count === 0 ? start : start - 1);

/**
 * Both sides of a file by what it is now, as its changes say what it was: so the old one is always that which they are
 * counted from. Nothing if the file is another one than that of the changes: by `was`, what it was before, that is seen
 * also of lines that the changes leave out.
 */
export function sidesOf(diff: FileDiffMetadata, now: string, was?: string): BothSides | undefined {
  const lines = linesOf(now);
  const before: Array<string> = [];
  let at = 0;
  const areNext = (known: ReadonlyArray<string>) =>
    known.every((line, index) => bare(line) === bare(lines[at + index]));
  const keep = (to: number) => {
    for (; at < to; at += 1) {
      before.push(lines[at] ?? "");
    }
  };
  for (const hunk of diff.hunks) {
    const start = linesBefore(hunk.additionStart, hunk.additionCount);
    if (start < at || start + hunk.additionCount > lines.length) {
      return undefined;
    }
    keep(start);
    if (before.length !== linesBefore(hunk.deletionStart, hunk.deletionCount)) {
      return undefined;
    }
    for (const part of hunk.hunkContent) {
      const count = part.type === "context" ? part.lines : part.additions;
      if (!areNext(diff.additionLines.slice(part.additionLineIndex, part.additionLineIndex + count))) {
        return undefined;
      }
      if (part.type === "context") {
        keep(at + count);
      } else {
        for (const line of diff.deletionLines.slice(part.deletionLineIndex, part.deletionLineIndex + part.deletions)) {
          before.push(line);
        }
        at += count;
      }
    }
  }
  keep(lines.length);
  const isAnother = was !== undefined && !Equal.equals(linesOf(was).map(bare), before.map(bare));
  return isAnother ? undefined : { before: before.join(""), now };
}
