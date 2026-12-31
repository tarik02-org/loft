import type { Nodes, Root, Text } from "hast";

/** So long a piece is at least, in letters. The last one, which still grows, is hardly read yet. */
const LEAST = 40;
/** What colors a code reads it as one text. */
const WHOLE = new Set(["code", "pre"]);

/** A text in pieces, cut between words. As it grows only the last one changes, and others come after it. */
export function piecesOf(text: string): ReadonlyArray<string> {
  const pieces: Array<string> = [];
  let from = 0;
  while (from < text.length) {
    const space = text.indexOf(" ", from + LEAST);
    const to = space === -1 ? text.length : space + 1;
    pieces.push(text.slice(from, to));
    from = to;
  }
  return pieces;
}

const inPiecesOf = <Child extends Nodes>(children: ReadonlyArray<Child>): Array<Child | Text> =>
  children.flatMap((child): ReadonlyArray<Child | Text> =>
    child.type === "text" ? piecesOf(child.value).map((value) => ({ type: "text", value })) : [child],
  );

function cut(node: Nodes): void {
  if (node.type === "root") {
    node.children = inPiecesOf(node.children);
    node.children.forEach(cut);
  } else if (node.type === "element" && !WHOLE.has(node.tagName)) {
    node.children = inPiecesOf(node.children);
    node.children.forEach(cut);
  }
}

/**
 * Has a text that is being written stand on the page in pieces. In one that is written anew the browser gives up what
 * somebody has selected, so with one for a whole paragraph nobody could select in it before it was finished.
 */
export const inPieces = () => (tree: Root) => {
  cut(tree);
};
