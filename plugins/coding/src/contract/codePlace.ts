import type { CodeLine, CommentedLines, DiffLine } from "@loft/domain/LineComment";

import type { CodePlace } from "./Forge.ts";

/** An unchanged line is one of the new code, also for who has chosen it in the old one. */
function placed({ side, number }: CodeLine, lines: ReadonlyArray<DiffLine>): CodePlace["first"] {
  const line = lines.find((one) => one[side] === number);
  return line === undefined || line.new === null
    ? { side, number, before: null }
    : { side: "new", number: line.new, before: line.old };
}

/** Where a host has a comment on these lines of a pull request. */
export const codePlaceOf = (
  { path, first, last, lines }: Pick<CommentedLines, "path" | "first" | "last" | "lines">,
  { commit, from }: Pick<CodePlace, "commit" | "from">,
): CodePlace => ({ commit, path, from, first: placed(first, lines), last: placed(last, lines) });
