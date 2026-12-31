import * as Schema from "effect/Schema";

// Where a terminal is scrolled to, said by the line that is at the top. The server sends all of it again whenever it is
// opened, and by then more may have been printed, the first lines may be gone, and lines may break elsewhere.

export const TerminalPlace = Schema.Struct({
  /** Its number among all that were printed. */
  line: Schema.Int,
  /** How much of it is above, where it takes several rows. */
  column: Schema.Int,
  /** What it says, and those below it: by that it is found where the numbers have changed. */
  texts: Schema.Array(Schema.String),
});
export type TerminalPlace = typeof TerminalPlace.Type;

/** The history and the screen, from the oldest row on. */
export interface TerminalRows {
  readonly count: number;
  readonly columns: number;
  /** How many there were before the first one. */
  readonly dropped: number;
  /** Whether it goes on with the line of the row before. */
  readonly continues: (row: number) => boolean;
  readonly textAt: (row: number) => string;
}

/** Enough to tell a line from others, such as several empty ones. */
const LINES = 3;
const LONGEST = 200;

/** The row that each line begins with. */
const beginnings = ({ count, continues }: TerminalRows): ReadonlyArray<number> =>
  Array.from({ length: count }, (_, row) => row).filter((row) => row === 0 || !continues(row));

function textOf({ count, continues, textAt }: TerminalRows, beginning: number, longest = LONGEST): string {
  let text = textAt(beginning);
  for (let row = beginning + 1; row < count && text.length < longest && continues(row); row += 1) {
    text += textAt(row);
  }
  return text.slice(0, longest).trimEnd();
}

/** All lines, each of them whole. */
export const linesOf = (rows: TerminalRows): ReadonlyArray<string> =>
  beginnings(rows).map((beginning) => textOf(rows, beginning, Infinity));

/** What to keep of a row that is at the top. */
export function placeAt(rows: TerminalRows, top: number): TerminalPlace {
  const all = beginnings(rows);
  const next = all.findIndex((row) => row > top);
  const line = (next === -1 ? all.length : next) - 1;
  return {
    line: rows.dropped + line,
    column: (top - (all[line] ?? top)) * rows.columns,
    texts: all.slice(line, line + LINES).map((beginning) => textOf(rows, beginning)),
  };
}

/** The row that is to be at the top for it: of the same line, or if that is gone, of the one nearest to where it was. */
export function rowFor(rows: TerminalRows, { line, column, texts }: TerminalPlace): number {
  const all = beginnings(rows);
  const about = Math.max(0, Math.min(line - rows.dropped, all.length - 1));
  const isIt = (index: number) =>
    texts.every((text, below) => {
      const beginning = all[index + below];
      return beginning !== undefined && textOf(rows, beginning) === text;
    });
  /** Lines that say nothing are all the same. */
  const isTold = texts.some((text) => text !== "");
  const byDistance = isTold ? all.flatMap((_, away) => [about + away, about - away]) : [];
  const found = byDistance.find((index) => index >= 0 && index < all.length && isIt(index)) ?? about;
  const beginning = all[found] ?? 0;
  const end = all[found + 1] ?? rows.count;
  return Math.min(beginning + Math.floor(column / rows.columns), Math.max(beginning, end - 1));
}
