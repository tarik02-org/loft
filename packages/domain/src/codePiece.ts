import type { LoadedFrom } from "./changes.ts";
import { hunksOf, rangeOf, selectedLines } from "./commentedLines.ts";
import type { FileLines } from "./commentedLines.ts";
import type { CodeLine, DiffLine } from "./LineComment.ts";
import type { ChangedFile } from "./Repository.ts";

/** How many lines above the one that is meant are shown with it. */
const ABOVE = 3;

export interface Piece {
  /** The one that is meant, at the end, with a few above it. */
  readonly rows: ReadonlyArray<DiffLine>;
  /** That one, as a comment on it has it. */
  readonly lines: FileLines;
}

/** A line of a patch with a few above it. The last line of the patch, if that one is not in it. */
export const pieceWith =
  (loadedFrom: LoadedFrom) =>
  (file: ChangedFile, patch: string, line: CodeLine | undefined): Piece | undefined => {
    const { diff } = loadedFrom(file, { text: patch, isTooLong: false });
    const hunks = hunksOf(diff);
    const isMeant = (row: DiffLine) => line !== undefined && row[line.side] === line.number;
    const hunk = hunks.find((rows) => rows.some(isMeant)) ?? hunks.at(-1) ?? [];
    const found = hunk.findIndex(isMeant);
    const at = found === -1 ? hunk.length - 1 : found;
    const row = hunk[at];
    if (row === undefined) {
      return undefined;
    }
    const meant: CodeLine = row.new === null ? { side: "old", number: row.old ?? 0 } : { side: "new", number: row.new };
    const lines = selectedLines(diff, rangeOf({ first: meant, last: meant }));
    return lines === undefined ? undefined : { rows: hunk.slice(Math.max(0, at - ABOVE), at + 1), lines };
  };
