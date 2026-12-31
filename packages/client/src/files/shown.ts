import * as PosixPath from "@loft/utils/PosixPath";
import binaryExtensions from "binary-extensions";

import { isDrawing, isPicture } from "#/files/markdownFiles.ts";

/** The longest text that is shown. */
export const LONGEST_TEXT = 512 * 1024;

const BINARY = new Set(binaryExtensions.map((ending) => ending.toLowerCase()));

/** Whether a tab can show what is in a file, as far as its name and its size say it. */
export function canBeShown({ name, size }: { readonly name: string; readonly size: number }): boolean {
  const ending = PosixPath.name(name).split(".").slice(1).at(-1)?.toLowerCase() ?? "";
  return isPicture(name) || isDrawing(name) || (size <= LONGEST_TEXT && !BINARY.has(ending));
}
