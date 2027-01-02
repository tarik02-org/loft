import type { CodeLine, CommentedFile, CommentedLines, DiffLine } from "@loft/domain/LineComment";

import type { CodeLines, CodePlace } from "./Forge.ts";

/** An unchanged line is one of the new code, also for who has chosen it in the old one. */
function placed({ side, number }: CodeLine, lines: ReadonlyArray<DiffLine>): CodeLines["first"] {
  const line = lines.find((one) => one[side] === number);
  return line === undefined || line.new === null
    ? { side, number, before: null }
    : { side: "new", number: line.new, before: line.old };
}

/** Where a host has a comment on these lines of a pull request, or on this file. */
export const codePlaceOf = (
  place: Pick<CommentedFile, "_tag" | "path"> | Pick<CommentedLines, "_tag" | "path" | "first" | "last" | "lines">,
  { commit, from }: Pick<CodePlace, "commit" | "from">,
): CodePlace => {
  const { path } = place;
  return place._tag === "File"
    ? { _tag: "File", commit, path, from }
    : {
        _tag: "Lines",
        commit,
        path,
        from,
        first: placed(place.first, place.lines),
        last: placed(place.last, place.lines),
      };
};
