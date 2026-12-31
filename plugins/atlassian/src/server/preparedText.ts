import type { BlockContent, Definition, DefinitionContent, Nodes, PhrasingContent, RootContent } from "mdast";

import { parseMarkdown } from "./markdown.ts";
import { isAttachment } from "./shownPicture.ts";

// Jira's two formats know fewer things than Markdown. What neither has is made here into what both have, so that nothing
// of it is lost in one of them alone.

export interface Picture {
  readonly type: "picture";
  readonly address: string;
  readonly name: string;
}
export type Inline =
  | Picture
  | { readonly type: "text" | "code"; readonly value: string }
  | { readonly type: "strong" | "emphasis" | "delete"; readonly children: ReadonlyArray<Inline> }
  | { readonly type: "link"; readonly address: string; readonly children: ReadonlyArray<Inline> }
  | { readonly type: "break" };

export interface Item {
  /** Of an item with a box. */
  readonly isDone: boolean | undefined;
  readonly children: ReadonlyArray<Block>;
  /** Where it stands in the text. */
  readonly at: number;
}

export type Block =
  | { readonly type: "paragraph"; readonly children: ReadonlyArray<Inline> }
  | { readonly type: "heading"; readonly level: number; readonly children: ReadonlyArray<Inline> }
  | { readonly type: "code"; readonly language: string; readonly value: string }
  | { readonly type: "rule" }
  | { readonly type: "quote"; readonly children: ReadonlyArray<Block> }
  | {
      readonly type: "list";
      /** What the first item counts as; none in a list without numbers. */
      readonly start: number | undefined;
      readonly items: ReadonlyArray<Item>;
      readonly at: number;
    }
  | { readonly type: "table"; readonly rows: ReadonlyArray<ReadonlyArray<ReadonlyArray<Inline>>> };

const definitionsIn = (node: Nodes): ReadonlyArray<Definition> =>
  node.type === "definition" ? [node] : "children" in node ? node.children.flatMap(definitionsIn) : [];

const text = (value: string): ReadonlyArray<Inline> => (value === "" ? [] : [{ type: "text", value }]);
const linkTo = (address: string, children: ReadonlyArray<Inline>): ReadonlyArray<Inline> =>
  address === "" ? children : [{ type: "link", address, children }];

/** With some words before it, in its first line if it begins with one. */
const withLead = (lead: string, blocks: ReadonlyArray<Block>): ReadonlyArray<Block> => {
  const [first, ...rest] = blocks;
  return first?.type === "paragraph"
    ? [{ type: "paragraph", children: [...text(`${lead} `), ...first.children] }, ...rest]
    : [{ type: "paragraph", children: text(lead) }, ...blocks];
};

/** What is in an item, with its box in words, for where there is none to press. */
export const withBox = ({ isDone, children }: Item): ReadonlyArray<Block> =>
  isDone === undefined ? children : withLead(isDone ? "[x]" : "[ ]", children);

/** The parser puts nothing else beside them. */
const isBlock = (node: RootContent): node is BlockContent | DefinitionContent =>
  [
    "blockquote",
    "code",
    "definition",
    "footnoteDefinition",
    "heading",
    "html",
    "list",
    "paragraph",
    "table",
    "thematicBreak",
  ].includes(node.type);

/** Markdown in the parts that both of Jira's formats have. */
export function preparedText(markdown: string): ReadonlyArray<Block> {
  const root = parseMarkdown(markdown);
  // Where links lead that are written as `[text][name]`. The first one counts.
  const addresses = new Map(
    definitionsIn(root)
      .map(({ identifier, url }) => [identifier, url] as const)
      .toReversed(),
  );

  const inlines = (nodes: ReadonlyArray<PhrasingContent>): ReadonlyArray<Inline> => nodes.flatMap(inline);
  const inline = (node: PhrasingContent): ReadonlyArray<Inline> => {
    switch (node.type) {
      case "text":
      case "html":
        return text(node.value);
      case "inlineCode":
        return [{ type: "code", value: node.value }];
      case "strong":
      case "emphasis":
      case "delete":
        return [{ type: node.type, children: inlines(node.children) }];
      case "link":
        return linkTo(node.url, inlines(node.children));
      case "linkReference":
        return linkTo(addresses.get(node.identifier) ?? "", inlines(node.children));
      case "image":
      case "imageReference": {
        const address = node.type === "image" ? node.url : (addresses.get(node.identifier) ?? "");
        const name = node.alt ?? "";
        // Another one would have to be uploaded to be shown.
        return isAttachment(address)
          ? [{ type: "picture", address, name }]
          : linkTo(address, text(name === "" ? address : name));
      }
      case "footnoteReference":
        return text(`[${node.label ?? node.identifier}]`);
      case "break":
        return [{ type: "break" }];
    }
  };

  const blocks = (nodes: ReadonlyArray<BlockContent | DefinitionContent>): ReadonlyArray<Block> => nodes.flatMap(block);
  const block = (node: BlockContent | DefinitionContent): ReadonlyArray<Block> => {
    const at = node.position?.start.offset ?? 0;
    switch (node.type) {
      case "paragraph":
        return [{ type: "paragraph", children: inlines(node.children) }];
      case "html":
        return [{ type: "paragraph", children: text(node.value) }];
      case "heading":
        return [{ type: "heading", level: node.depth, children: inlines(node.children) }];
      case "code":
        return [{ type: "code", language: node.lang ?? "", value: node.value }];
      case "thematicBreak":
        return [{ type: "rule" }];
      case "blockquote":
        return [{ type: "quote", children: blocks(node.children) }];
      case "list":
        return [
          {
            type: "list",
            start: node.ordered === true ? (node.start ?? 1) : undefined,
            items: node.children.map((item) => ({
              isDone: item.checked ?? undefined,
              children: blocks(item.children),
              at: item.position?.start.offset ?? 0,
            })),
            at,
          },
        ];
      case "table":
        return [
          { type: "table", rows: node.children.map((row) => row.children.map((cell) => inlines(cell.children))) },
        ];
      case "footnoteDefinition":
        return withLead(`[${node.label ?? node.identifier}]`, blocks(node.children));
      case "definition":
        return [];
    }
  };
  return blocks(root.children.filter(isBlock));
}
