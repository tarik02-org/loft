import { diffLines } from "diff";

/** How many lines may be others before it is no use to look for those that are the same. */
const MOST_OTHERS = 1000;

/** Lines and characters are counted from 0 on, as the editor does. */
interface TextPlace {
  readonly line: number;
  readonly character: number;
}
interface TextEdit {
  readonly range: { readonly start: TextPlace; readonly end: TextPlace };
  readonly newText: string;
}

/** Lines that are one below the other in both, or that are others there. */
interface Piece {
  readonly isSame: boolean;
  readonly before: string;
  readonly after: string;
}

const breaksIn = (text: string): number => text.split("\n").length - 1;

function piecesOf(before: string, after: string): ReadonlyArray<Piece> {
  const pieces: Array<Piece> = [];
  for (const { added, removed, value } of diffLines(before, after, { maxEditLength: MOST_OTHERS }) ?? [
    { added: false, removed: true, value: before },
    { added: true, removed: false, value: after },
  ]) {
    const last = pieces.at(-1);
    if (!added && !removed) {
      pieces.push({ isSame: true, before: value, after: value });
    } else if (last === undefined || last.isSame) {
      pieces.push({ isSame: false, before: removed ? value : "", after: added ? value : "" });
    } else {
      pieces.splice(-1, 1, {
        isSame: false,
        before: removed ? last.before + value : last.before,
        after: added ? last.after + value : last.after,
      });
    }
  }
  return pieces;
}

/**
 * What makes one text of another, line by line, and where a line is then, by its number from 1 on and how much of it: what
 * a person reads stays where it is.
 */
export function textChanges(before: string, after: string) {
  const edits: Array<TextEdit> = [];
  const moves: Array<{ readonly isSame: boolean; readonly from: number; readonly to: number }> = [];
  let [from, to] = [0, 0];
  for (const piece of piecesOf(before, after)) {
    moves.push({ isSame: piece.isSame, from, to });
    const end = from + breaksIn(piece.before);
    if (!piece.isSame) {
      edits.push({
        range: {
          start: { line: from, character: 0 },
          end: { line: end, character: piece.before.length - piece.before.lastIndexOf("\n") - 1 },
        },
        newText: piece.after,
      });
    }
    [from, to] = [end, to + breaksIn(piece.after)];
  }
  const lines = breaksIn(after) + 1;
  return {
    edits,
    lineAfter: (line: number): number => {
      const at = moves.findLastIndex((move) => move.from <= line - 1);
      const [move, next] = [moves[at], moves[at + 1]];
      if (move === undefined) {
        return line;
      }
      const moved = line - move.from + move.to;
      return move.isSame ? moved : Math.min(moved, next === undefined ? lines : next.to + 1);
    },
  };
}
