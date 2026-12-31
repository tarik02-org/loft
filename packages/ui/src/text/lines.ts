import type { Nodes, Root } from "hast";

/** What says in which line of a file something is, as lines of code do. */
export interface Numbered {
  readonly "data-anchor"?: number | undefined;
}

/** What can be long and has its parts below each other. */
const PARTS = new Set(["li", "tr"]);
/** What may be folded has no place on the page then, and footnotes are at the end, whatever line they are in. */
const APART = new Set(["details", "section"]);

/** Has each block of a text say its line, and what lists and tables are made of too. The text begins in line `first`. */
export function withLines(first: number) {
  const number = (node: Nodes, isBlock: boolean) => {
    if (node.type !== "element" && node.type !== "root") {
      return;
    }
    if (node.type === "element") {
      if (node.position !== undefined && (isBlock || PARTS.has(node.tagName))) {
        node.properties = { ...node.properties, "data-anchor": first + node.position.start.line - 1 };
      }
      if (APART.has(node.tagName)) {
        return;
      }
    }
    for (const child of node.children) {
      number(child, node.type === "root");
    }
  };
  return (tree: Root) => {
    number(tree, false);
  };
}
