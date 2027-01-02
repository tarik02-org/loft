import { MAX_COMMENTED_LINES } from "./LineComment.ts";
import type { Loaded } from "./changes.ts";
import type { CodeLine, CommentedFile, CommentedLines, CommentedPlace, DiffLine } from "./LineComment.ts";
import { nearestLine } from "./codeAnchor.ts";
import { linesBefore } from "./wholeFile.ts";
import * as Excerpt from "@loft/utils/Excerpt";
import type { FileDiffMetadata, SelectedLineRange, SelectionSide } from "@pierre/diffs";

/** Lines of one file. */
export type FileLines = Omit<CommentedLines, "of" | "path">;
/** What of one file a comment is on: some of its lines, a place in a picture, or all of it. */
export type PlaceInFile = FileLines | Pick<CommentedPlace, "_tag" | "place"> | Pick<CommentedFile, "_tag">;

/** How many lines around those that are meant are told with them. */
const AROUND = 3;
/** Together less than what can be sent. */
const LONGEST = 16_000;
const LONGEST_LINE = 2000;
const LONGEST_AROUND = 600;

const shortened = (line: DiffLine, longest: number): DiffLine =>
  line.text.length > longest ? { ...line, text: Excerpt.clip(line.text, longest) } : line;

const around = (lines: ReadonlyArray<DiffLine>) => lines.map((line) => shortened(line, LONGEST_AROUND));

const plain = (text: string | undefined) => (text ?? "").replace(/\r?\n$|\r$/, "");

/** By the hunks, as the view makes a diff whole in its place, and gives it new ones. */
const linesByHunks = new WeakMap<FileDiffMetadata["hunks"], ReadonlyArray<ReadonlyArray<DiffLine>>>();

/**
 * The lines that a diff can show, as they stand below each other, by the parts that it has. One that has the whole file is
 * a single part, whatever of it is folded.
 */
export function hunksOf(diff: FileDiffMetadata): ReadonlyArray<ReadonlyArray<DiffLine>> {
  const known = linesByHunks.get(diff.hunks);
  if (known !== undefined) {
    return known;
  }
  const changed = changedHunksOf(diff);
  const hunks = diff.isPartial || changed.length === 0 ? changed : [withLinesBetween(diff, changed)];
  linesByHunks.set(diff.hunks, hunks);
  return hunks;
}

function withLinesBetween(diff: FileDiffMetadata, hunks: ReadonlyArray<ReadonlyArray<DiffLine>>) {
  const lines: DiffLine[] = [];
  let [old, now] = [1, 1];
  const keep = (to: number) => {
    for (; now <= to; now += 1, old += 1) {
      lines.push({ old, new: now, text: plain(diff.additionLines[now - 1]) });
    }
  };
  for (const [index, { additionStart, additionCount, deletionCount }] of diff.hunks.entries()) {
    keep(linesBefore(additionStart, additionCount));
    for (const line of hunks[index] ?? []) {
      lines.push(line);
    }
    now += additionCount;
    old += deletionCount;
  }
  keep(diff.additionLines.length);
  return lines;
}

const changedHunksOf = (diff: FileDiffMetadata) =>
  diff.hunks.map((hunk) => {
    const lines: DiffLine[] = [];
    let [old, now] = [hunk.deletionStart, hunk.additionStart];
    let [oldAt, nowAt] = [hunk.deletionLineIndex, hunk.additionLineIndex];
    for (const part of hunk.hunkContent) {
      const [both, removed, added] = part.type === "context" ? [part.lines, 0, 0] : [0, part.deletions, part.additions];
      for (let index = 0; index < both; index += 1) {
        lines.push({ old: old + index, new: now + index, text: plain(diff.additionLines[nowAt + index]) });
      }
      for (let index = 0; index < removed; index += 1) {
        lines.push({ old: old + index, new: null, text: plain(diff.deletionLines[oldAt + index]) });
      }
      for (let index = 0; index < added; index += 1) {
        lines.push({ old: null, new: now + index, text: plain(diff.additionLines[nowAt + index]) });
      }
      old += both + removed;
      oldAt += both + removed;
      now += both + added;
      nowAt += both + added;
    }
    return lines;
  });

/** Where something at a line is to stand: there, or at the nearest line that the diff can show. */
export const nearestIn = (
  diff: FileDiffMetadata,
  line: { readonly number: number; readonly side: SelectionSide },
): number | undefined =>
  diff.isPartial || diff.hunks.length === 0
    ? nearestLine(diff.hunks, line)
    : Math.min(Math.max(line.number, 1), diff[line.side === "additions" ? "additionLines" : "deletionLines"].length);

/**
 * The first line that a press shows of those that stand folded before a hunk, or after the last one: the next `count`
 * from above, or with `isFromBelow` the last ones. `isFolded` says it of a file that is whole.
 */
export function firstUnfolded(
  { hunks, isPartial, additionLines }: FileDiffMetadata,
  index: number,
  { isFromBelow, count }: { readonly isFromBelow: boolean; readonly count: number },
  isFolded: (line: number) => boolean,
): number {
  const [before, after] = [hunks[index - 1], hunks[index]];
  let first =
    before === undefined ? 1 : linesBefore(before.additionStart, before.additionCount) + before.additionCount + 1;
  let last = after === undefined ? additionLines.length : linesBefore(after.additionStart, after.additionCount);
  if (!isPartial) {
    while (first < last && !isFolded(first)) {
      first += 1;
    }
    while (last > first && !isFolded(last)) {
      last -= 1;
    }
  }
  return isFromBelow && after !== undefined ? Math.max(first, last - count + 1) : first;
}

/** Where a line is in the file as it is now. One that was removed stood before the next one that is there. */
export function numberNow(diff: FileDiffMetadata, line: CodeLine): number {
  const all = hunksOf(diff).flat();
  const at = indexIn(all, line);
  const next = at === -1 ? undefined : all.find(({ new: now }, index) => index >= at && now !== null);
  // Of a file that is deleted, all lines are old ones.
  return next?.new ?? line.number;
}

const isInHunk = (hunk: FileDiffMetadata["hunks"][number], { side, number }: CodeLine): boolean => {
  const [start, count] =
    side === "new" ? [hunk.additionStart, hunk.additionCount] : [hunk.deletionStart, hunk.deletionCount];
  return number >= start && number < start + count;
};
/** Whether the changes came with these lines, and none between them was left out. Some hosts take comments only there. */
export const areInOneHunk = (diff: FileDiffMetadata, { first, last }: Pick<FileLines, "first" | "last">): boolean =>
  diff.hunks.some((hunk) => isInHunk(hunk, first) && isInHunk(hunk, last));

/** What a line is known by: its number now, or the one it had. */
const codeLineOf = (line: DiffLine): CodeLine =>
  line.new === null ? { side: "old", number: line.old ?? 0 } : { side: "new", number: line.new };

const indexIn = (lines: ReadonlyArray<DiffLine>, { side, number }: CodeLine) =>
  lines.findIndex((line) => line[side] === number);

/** The sides of a diff, as they are called here and in the view. */
export const SIDES = { additions: "new", deletions: "old" } as const satisfies Record<SelectionSide, CodeLine["side"]>;
export const VIEW_SIDES = { new: "additions", old: "deletions" } as const satisfies Record<
  CodeLine["side"],
  SelectionSide
>;

const linesFrom = (diff: FileDiffMetadata, from: number, to: number): FileLines | undefined => {
  const hunks = hunksOf(diff);
  const all = hunks.flat();
  const [first, last] = [all[from], all[to]];
  if (first === undefined || last === undefined) {
    return undefined;
  }
  // What is around them is in the same part of the diff: beyond it are lines that are not shown.
  const partOf = (line: DiffLine) => hunks.find((lines) => lines.includes(line)) ?? [];
  const [before, after] = [partOf(first), partOf(last)];
  let length = 0;
  const lines = all
    .slice(from, Math.min(to + 1, from + MAX_COMMENTED_LINES))
    .map((line) => shortened(line, LONGEST_LINE))
    .filter((line, index) => {
      length += line.text.length;
      return index === 0 || length <= LONGEST;
    });
  return {
    _tag: "Lines",
    first: codeLineOf(first),
    last: codeLineOf(last),
    lines,
    count: to - from + 1,
    above: around(before.slice(Math.max(0, before.indexOf(first) - AROUND), before.indexOf(first))),
    below: around(after.slice(after.indexOf(last) + 1, after.indexOf(last) + 1 + AROUND)),
  };
};

/** The lines that somebody has selected, from whichever end they began. */
export function selectedLines(diff: FileDiffMetadata, range: SelectedLineRange): FileLines | undefined {
  const all = hunksOf(diff).flat();
  const [one, other] = [
    indexIn(all, { side: SIDES[range.side ?? "additions"], number: range.start }),
    indexIn(all, { side: SIDES[range.endSide ?? range.side ?? "additions"], number: range.end }),
  ];
  return one === -1 || other === -1 ? undefined : linesFrom(diff, Math.min(one, other), Math.max(one, other));
}

/** The same words, and removed if they were: a line that was added may be an old one by now. */
const isSame = (known: DiffLine, line: DiffLine | undefined) =>
  line !== undefined &&
  (known.new === null) === (line.new === null) &&
  known.text === shortened(line, LONGEST_LINE).text;

/**
 * Where lines are in a diff that may be another one by now: where they were, or the nearest place with the same.
 * Nothing if they are not there any more.
 */
export function linesNow(
  diff: FileDiffMetadata,
  { first, lines, count }: Pick<FileLines, "first" | "lines" | "count">,
): FileLines | undefined {
  const all = hunksOf(diff).flat();
  const isAt = (index: number) =>
    lines.length > 0 &&
    // Of very many only the first are known, and the rest may be gone.
    index + count <= all.length &&
    lines.every((line, offset) => isSame(line, all[index + offset]));
  const distance = (index: number) => Math.abs((all[index]?.[first.side] ?? Infinity) - first.number);
  const [at] = all
    .flatMap((_, index) => (isAt(index) ? [index] : []))
    .toSorted((one, other) => distance(one) - distance(other));
  return at === undefined ? undefined : linesFrom(diff, at, at + count - 1);
}

/** Whether lines may be some that a diff leaves out. Those have not changed, so they are in both files. */
export const mayBeLeftOut = (
  diff: FileDiffMetadata,
  lines: Pick<FileLines, "first" | "last" | "lines" | "count">,
): boolean =>
  diff.isPartial &&
  lines.lines.some((line) => line.old !== null && line.new !== null) &&
  (!areInOneHunk(diff, lines) || linesNow(diff, lines) === undefined);

/**
 * Where lines are in the changes of a file. Others may read the same, such as a bracket, so nothing is said of lines that
 * were left out until the whole file is there.
 */
export const linesIn = (
  { diff, canBeWhole = false }: Pick<Loaded, "diff" | "canBeWhole">,
  lines: Pick<FileLines, "first" | "last" | "lines" | "count">,
): FileLines | undefined => (canBeWhole && mayBeLeftOut(diff, lines) ? undefined : linesNow(diff, lines));

/** As the view has them. */
export const rangeOf = ({ first, last }: Pick<FileLines, "first" | "last">): Required<SelectedLineRange> => ({
  start: first.number,
  side: VIEW_SIDES[first.side],
  end: last.number,
  endSide: VIEW_SIDES[last.side],
});

/** The next line that a key goes to, from the first one there is if nothing is selected. Over those that are folded. */
export function stepped(
  diffs: ReadonlyArray<{ readonly path: string; readonly diff: FileDiffMetadata }>,
  from: { readonly path: string; readonly line: CodeLine } | undefined,
  by: 1 | -1,
  isShown: (path: string, line: CodeLine) => boolean = () => true,
): { readonly path: string; readonly line: CodeLine } | undefined {
  const all = diffs.flatMap(({ path, diff }) =>
    hunksOf(diff)
      .flat()
      .map((line) => ({ path, line: codeLineOf(line) })),
  );
  const at = all.findIndex(
    ({ path, line }) => path === from?.path && line.side === from.line.side && line.number === from.line.number,
  );
  let next = at === -1 ? (by === 1 ? 0 : all.length - 1) : at + by;
  for (let one = all[next]; one !== undefined; next += by, one = all[next]) {
    if (isShown(one.path, one.line)) {
      return one;
    }
  }
  return all[at];
}
