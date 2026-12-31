import type { ChangedFile } from "./Repository.ts";
import type { FileDiffMetadata, ScrollAnchor } from "@pierre/diffs";
import * as Schema from "effect/Schema";

/** Where changes are scrolled to: by a line of a file, as only what is near is drawn and has a height. */
export const CodeAnchor = Schema.Struct({
  path: Schema.String,
  /** None for the head of a file. */
  line: Schema.NullOr(Schema.Struct({ number: Schema.Int, side: Schema.Literals(["additions", "deletions"]) })),
  /** From the top edge of what is in sight to its top. */
  offset: Schema.Finite,
  /** The files after it, the nearest first, for when it has no changes any more. */
  after: Schema.Array(Schema.String),
  index: Schema.Int,
});
export type CodeAnchor = typeof CodeAnchor.Type;

/** How many files to remember. */
const AROUND = 8;
type Files = ReadonlyArray<Pick<ChangedFile, "path">>;

/** Nothing for the top: who is there wants to see what comes there. */
export function codeAnchorFrom(anchor: ScrollAnchor, files: Files): CodeAnchor | undefined {
  if (anchor.type === "position") {
    return undefined;
  }
  const index = files.findIndex(({ path }) => path === anchor.id);
  return {
    path: anchor.id,
    line: anchor.type === "line" ? { number: anchor.lineNumber, side: anchor.side ?? "additions" } : null,
    offset: anchor.viewportOffset,
    after: files.slice(index + 1, index + 1 + AROUND).map(({ path }) => path),
    index,
  };
}

/** The file to begin at: the one there was, or the nearest there is. Its changes are needed before anything is drawn. */
export function fileToShow({ path, after, index }: CodeAnchor, files: Files): string | undefined {
  const there = new Set(files.map((file) => file.path));
  return [path, ...after].find((one) => there.has(one)) ?? files[Math.min(Math.max(index, 0), files.length - 1)]?.path;
}

type Hunks = ReadonlyArray<
  Pick<FileDiffMetadata["hunks"][number], "additionStart" | "additionCount" | "deletionStart" | "deletionCount">
>;

/** The line itself, or the one nearest to it that is shown. */
export function nearestLine(hunks: Hunks, { number, side }: NonNullable<CodeAnchor["line"]>): number | undefined {
  const near = hunks.flatMap((hunk) => {
    const [start, count] =
      side === "additions" ? [hunk.additionStart, hunk.additionCount] : [hunk.deletionStart, hunk.deletionCount];
    return count === 0 ? [] : [Math.min(Math.max(number, start), start + count - 1)];
  });
  return near.toSorted((one, other) => Math.abs(one - number) - Math.abs(other - number))[0];
}

export function viewAnchorOf(
  anchor: CodeAnchor,
  files: Files,
  hunksOf: (path: string) => Hunks | undefined,
): ScrollAnchor | undefined {
  const path = fileToShow(anchor, files);
  if (path === undefined) {
    return undefined;
  }
  if (path !== anchor.path) {
    return { type: "item", id: path, viewportOffset: 0 };
  }
  const { line, offset } = anchor;
  const lineNumber = line === null ? undefined : nearestLine(hunksOf(path) ?? [], line);
  return line === null || lineNumber === undefined
    ? { type: "item", id: path, viewportOffset: offset }
    : { type: "line", id: path, lineNumber, side: line.side, viewportOffset: offset };
}
