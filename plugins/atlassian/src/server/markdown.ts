import type { BlockContent, Paragraph, PhrasingContent, Root, RootContent } from "mdast";
import { gfmStrikethroughToMarkdown } from "mdast-util-gfm-strikethrough";
import { gfmTableToMarkdown } from "mdast-util-gfm-table";
import { gfmTaskListItemToMarkdown } from "mdast-util-gfm-task-list-item";
import { defaultHandlers, toMarkdown } from "mdast-util-to-markdown";
import type { Handlers } from "mdast-util-to-markdown";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";

const parser = unified().use(remarkParse).use(remarkGfm);

export const parseMarkdown = (text: string): Root => parser.parse(text);

/** Not all of GFM: with its addresses, one in a text would be written so that it is none any more. */
const extensions = [
  gfmStrikethroughToMarkdown(),
  gfmTableToMarkdown({ tablePipeAlign: false }),
  gfmTaskListItemToMarkdown(),
];

/** A `&` means something only where it ends with `;`. Addresses have it, and are copied as they stand. */
const withPlainAnds = (text: string): string => text.replaceAll(/(?<!\\)((?:\\\\)*)\\&(?!#?\w+;)/g, "$1&");
const handlers = {
  text: (...given) => withPlainAnds(defaultHandlers.text(...given)),
  link: (...given) => withPlainAnds(defaultHandlers.link(...given)),
} satisfies Partial<Handlers>;

export const writeMarkdown = (children: ReadonlyArray<RootContent>): string =>
  toMarkdown(
    { type: "root", children: [...children] },
    { bullet: "-", emphasis: "*", listItemIndent: "one", resourceLink: true, rule: "-", extensions, handlers },
  ).trimEnd();

/** The spaces at the edges of a text, which end or begin nothing in Markdown, and what is between them. */
const edgesOf = (children: ReadonlyArray<PhrasingContent>) => {
  const [first, last] = [children[0], children.at(-1)];
  const before = first?.type === "text" ? (/^\s+/.exec(first.value)?.[0] ?? "") : "";
  const after = last?.type === "text" ? (/\s+$/.exec(last.value)?.[0] ?? "") : "";
  const core = children.flatMap((node, index) => {
    if (node.type !== "text") {
      return [node];
    }
    const start = index === 0 ? node.value.trimStart() : node.value;
    const value = index === children.length - 1 ? start.trimEnd() : start;
    return value === "" ? [] : [textOf(value)];
  });
  return { before, core, after };
};

export const textOf = (value: string): PhrasingContent => ({ type: "text", value });
/** An address that a reader finds as one by itself. */
export const addressOf = (value: string): PhrasingContent => ({ type: "html", value });

/** With spaces at the edges outside, as a sign beside a space ends nothing. */
export const marked = (
  children: ReadonlyArray<PhrasingContent>,
  mark: (core: Array<PhrasingContent>) => PhrasingContent,
): ReadonlyArray<PhrasingContent> => {
  const { before, core, after } = edgesOf(children);
  return core.length === 0
    ? children
    : [...(before === "" ? [] : [textOf(before)]), mark(core), ...(after === "" ? [] : [textOf(after)])];
};

/** A paragraph, unless nothing is in it. */
export const paragraphOf = (children: ReadonlyArray<PhrasingContent>): ReadonlyArray<Paragraph> => {
  const { core } = edgesOf(children);
  return core.length === 0 ? [] : [{ type: "paragraph", children: core }];
};

const DEPTHS = [1, 2, 3, 4, 5, 6] as const;
export const headingOf = (level: number, children: ReadonlyArray<PhrasingContent>): BlockContent => ({
  type: "heading",
  depth: DEPTHS[level - 1] ?? 6,
  children: [...children],
});

/** What Markdown cannot show, by its name. */
export const notShown = (kind: string, name: string | undefined): PhrasingContent => ({
  type: "emphasis",
  children: [textOf(`(${kind}${name === undefined ? "" : ` ${name}`}, not shown here)`)],
});

/** Rows as Markdown has them: all of the same length, the first one with the names of the columns. */
export const tableOf = (rows: ReadonlyArray<ReadonlyArray<ReadonlyArray<PhrasingContent>>>): BlockContent => ({
  type: "table",
  children: rows.map((cells) => ({
    type: "tableRow",
    children: cells.map((cell) => ({ type: "tableCell", children: edgesOf(cell).core })),
  })),
});
