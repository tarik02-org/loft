import type { DiffLine } from "@loft/domain/LineComment";
import { parsePatch } from "diff";
import * as Result from "effect/Result";

export interface PatchLine extends DiffLine {
  /** Which line comes next in each code, also in the one that it is not in. */
  readonly next: { readonly old: number; readonly new: number };
}

/** The lines of what a host shows of a file; nothing if that cannot be read. */
export const linesOfPatch = (patch: string): ReadonlyArray<PatchLine> | undefined => {
  const parsed = Result.try(() => parsePatch(patch));
  if (Result.isFailure(parsed)) {
    return undefined;
  }

  return parsed.success
    .flatMap(({ hunks }) => hunks)
    .flatMap(({ oldStart, oldLines, newStart, newLines, lines }) => {
      // `diff` counts a side without lines from 1, where git writes 0.
      let before = oldLines === 0 ? oldStart - 1 : oldStart;
      let now = newLines === 0 ? newStart - 1 : newStart;

      return lines.flatMap((line): ReadonlyArray<PatchLine> => {
        const text = line.slice(1);
        const next = { old: before, new: now };

        switch (line.slice(0, 1)) {
          case "-":
            return [{ old: before++, new: null, text, next }];
          case "+":
            return [{ old: null, new: now++, text, next }];
          case "\\":
            return [];
          default:
            return [{ old: before++, new: now++, text, next }];
        }
      });
    });
};
