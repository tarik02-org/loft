import type { Nodes } from "mdast";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";

const parser = unified().use(remarkParse).use(remarkGfm);

/** What means something for all of a text, wherever it stands: without it, the rest would be another text. */
const REACHES_FAR = new Set<string>(["definition", "footnoteDefinition"]);

const wordsIn = (node: Nodes): string =>
  "children" in node
    ? node.children.map(wordsIn).join("")
    : node.type === "break"
      ? " "
      : "value" in node
        ? node.value.replaceAll("\n", " ")
        : node.type === "image"
          ? (node.alt ?? "")
          : "";

export interface Lead {
  /** In Markdown, for a `Markdown` that `isLine`. */
  readonly text: string;
  /** Its words alone, such as for a name. */
  readonly words: string;
  /** What comes after it, in Markdown. */
  readonly rest: string;
}

/** The paragraph or heading that a text in Markdown begins with, apart from the rest; nothing where it has none. */
export function leadOf(markdown: string): Lead | undefined {
  const { children } = parser.parse(markdown);
  const [first] = children;
  if (
    first?.position?.end.offset === undefined ||
    (first.type !== "paragraph" && first.type !== "heading") ||
    children.some(({ type }) => REACHES_FAR.has(type))
  ) {
    return undefined;
  }
  const { start, end } = first.position;
  return {
    text: markdown.slice(start.offset, end.offset),
    words: wordsIn(first),
    // The next block may begin with spaces that mean something.
    rest: markdown
      .slice(end.offset)
      .replace(/^(?:[^\S\n]*\n)+/, "")
      .trimEnd(),
  };
}
