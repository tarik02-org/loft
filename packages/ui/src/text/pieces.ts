import type { Element, ElementContent, Root, RootContent, Text } from "hast";

/** So long a piece is at least, in letters. The last one, which still grows, is hardly read yet. */
const LEAST = 40;
/** What colors a code reads it as one text, and so does what draws a link. */
const WHOLE = new Set(["a", "code", "pre"]);
/** A word, with the room after it. One without an end, as in languages that write none, is cut too. */
const WORD = /\s*\S{1,24}\s*/g;
const ADDRESS = /^(?:https?:\/\/|www\.)/;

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

const span = (children: Array<ElementContent>, comes?: "comes-word" | "comes-whole"): Element => ({
  type: "element",
  tagName: "span",
  properties: comes === undefined ? {} : { className: [comes] },
  children,
});
/** Code within a line, or an address that nobody has named: nothing of it was there before. */
const comesWhole = ({ tagName, children: [first] }: Element) =>
  tagName === "code" || (tagName === "a" && first?.type === "text" && ADDRESS.test(first.value));

interface PiecesOptions {
  /** From where on in the source the text is new, and comes to light word by word. */
  readonly fresh?: number | undefined;
}
/**
 * Has a text that is being written stand on the page in pieces. In one that is written anew the browser gives up what
 * somebody has selected, so with one for a whole paragraph nobody could select in it before it was finished. A piece with
 * something new in it has its words by themselves until all of it has come.
 */
export const inPieces =
  ({ fresh = Infinity }: PiecesOptions = {}) =>
  (tree: Root) => {
    let at = 0;
    const cutText = (text: Text): ReadonlyArray<Text | Element> => {
      let from = text.position?.start.offset ?? at;
      at = from + text.value.length;
      return text.value.trim() === ""
        ? [text]
        : piecesOf(text.value).map((value) => {
            const start = from;
            from += value.length;
            return from <= fresh
              ? span([{ type: "text", value }])
              : span(
                  [...value.matchAll(WORD)].map(({ 0: word, index }) =>
                    span([{ type: "text", value: word }], start + index >= fresh ? "comes-word" : undefined),
                  ),
                );
          });
    };
    const cut = <Child extends ElementContent | RootContent>(children: ReadonlyArray<Child>) =>
      children.flatMap((child): ReadonlyArray<Child | Text | Element> => {
        if (child.type === "text") {
          return cutText(child);
        }
        if (child.type !== "element") {
          return [child];
        }
        const start = child.position?.start.offset ?? at;
        if (WHOLE.has(child.tagName)) {
          at = child.position?.end.offset ?? at;
          return [comesWhole(child) ? span([child], start >= fresh ? "comes-whole" : undefined) : child];
        }
        child.children = cut(child.children);
        return [child];
      });
    tree.children = cut(tree.children);
  };
