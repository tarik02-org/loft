import type { BlockContent, List, ListItem, PhrasingContent } from "mdast";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import type * as Schema from "effect/Schema";

import { readAdf } from "./adf.ts";
import type { AdfMark, AdfNode } from "./adf.ts";
import { addressOf, headingOf, marked, paragraphOf, notShown, tableOf, textOf, writeMarkdown } from "./markdown.ts";
import { isAttachment } from "./shownPicture.ts";

const childrenOf = ({ content = [] }: AdfNode) => content;

const attribute = ({ attrs = {} }: Pick<AdfNode, "attrs">, ...names: ReadonlyArray<string>): string | undefined =>
  names.map((name) => attrs[name]).find((value): value is string => typeof value === "string" && value !== "");
const count = ({ attrs = {} }: AdfNode, name: string, otherwise: number): number => {
  const value = Number(attrs[name]);
  return Number.isInteger(value) && value > 0 ? value : otherwise;
};

/** What stands within a line. */
const INLINE = new Set([
  "text",
  "hardBreak",
  "mention",
  "emoji",
  "inlineCard",
  "status",
  "date",
  "mediaInline",
  "placeholder",
  "inlineExtension",
]);

const attachment = (node: AdfNode): PhrasingContent => {
  const [name, url] = [attribute(node, "alt", "__fileName"), attribute(node, "url")];
  return url !== undefined && isAttachment(url)
    ? { type: "image", url, alt: name ?? "" }
    : notShown("attachment", name);
};

const MARKS = { strong: "strong", em: "emphasis", strike: "delete" } as const;
const isMark = (type: string): type is keyof typeof MARKS => Object.hasOwn(MARKS, type);

/** Something in a line, with the marks that Markdown has too. */
interface Marked {
  readonly nodes: ReadonlyArray<PhrasingContent>;
  readonly marks: ReadonlyArray<AdfMark>;
}

const isSame = (one: AdfMark, other: AdfMark): boolean =>
  one.type === other.type && attribute(one, "href") === attribute(other, "href");

const withMark = (nodes: ReadonlyArray<PhrasingContent>, mark: AdfMark): ReadonlyArray<PhrasingContent> => {
  const { type } = mark;
  const url = attribute(mark, "href") ?? "";
  const [only, ...others] = nodes;
  if (others.length === 0 && only?.type === "text" && only.value === url) {
    return [addressOf(url)];
  }
  return marked(nodes, (children) =>
    isMark(type) ? { type: MARKS[type], children } : { type: "link", url, children },
  );
};

/** Code that was split is one again. */
const joined = (nodes: ReadonlyArray<PhrasingContent>): ReadonlyArray<PhrasingContent> => {
  const all: Array<PhrasingContent> = [];
  for (const node of nodes) {
    const last = all.at(-1);
    if (last?.type === "inlineCode" && node.type === "inlineCode") {
      all.splice(-1, 1, { type: "inlineCode", value: last.value + node.value });
    } else {
      all.push(node);
    }
  }
  return all;
};

/**
 * Each mark once around all that has it. Jira splits a text wherever a mark begins or ends, also one that Markdown has
 * nothing for.
 */
const grouped = (texts: ReadonlyArray<Marked>): ReadonlyArray<PhrasingContent> => {
  const [first] = texts;
  if (first === undefined) {
    return [];
  }
  const reachOf = (mark: AdfMark): number => {
    const end = texts.findIndex(({ marks }) => !marks.some((other) => isSame(mark, other)));
    return end === -1 ? texts.length : end;
  };
  const [outer] = first.marks
    .map((mark) => ({ mark, reach: reachOf(mark) }))
    .toReversed()
    .toSorted((one, other) => other.reach - one.reach);
  if (outer === undefined) {
    return [...first.nodes, ...grouped(texts.slice(1))];
  }
  const inside = texts
    .slice(0, outer.reach)
    .map(({ nodes, marks }) => ({ nodes, marks: marks.filter((mark) => !isSame(mark, outer.mark)) }));
  return [...withMark(joined(grouped(inside)), outer.mark), ...grouped(texts.slice(outer.reach))];
};

/** What a node that is not known says itself. New ones come, and what is in them must not be lost. */
const ownWords = (node: AdfNode): ReadonlyArray<PhrasingContent> => {
  const words = node.text ?? attribute(node, "text", "title", "alt", "label", "shortName");
  const address = attribute(node, "url", "href");
  return words !== undefined ? [textOf(words)] : address === undefined ? [] : [addressOf(address)];
};

const inline = (node: AdfNode): ReadonlyArray<PhrasingContent> => {
  switch (node.type) {
    case "hardBreak":
      return [{ type: "break" }];
    case "emoji":
      return [textOf(attribute(node, "text", "shortName") ?? "")];
    case "inlineCard":
      return [addressOf(attribute(node, "url") ?? "")];
    case "date":
      return Option.match(DateTime.make(Number(node.attrs?.["timestamp"])), {
        onNone: () => [],
        onSome: (date) => [textOf(DateTime.formatIsoDateUtc(date))],
      });
    case "media":
    case "mediaInline":
      return [attachment(node)];
    default:
      return [...ownWords(node), ...inlines(childrenOf(node))];
  }
};
const markedOf = (node: AdfNode): Marked => {
  if (node.type !== "text") {
    return { nodes: inline(node), marks: [] };
  }
  const { text = "", marks = [] } = node;
  const links = marks.filter((mark) => mark.type === "link" && attribute(mark, "href") !== undefined).slice(0, 1);
  return marks.some(({ type }) => type === "code")
    ? { nodes: [{ type: "inlineCode", value: text }], marks: links }
    : { nodes: [textOf(text)], marks: [...marks.filter(({ type }) => isMark(type)), ...links] };
};
const inlines = (nodes: ReadonlyArray<AdfNode>): ReadonlyArray<PhrasingContent> => joined(grouped(nodes.map(markedOf)));

const plain = (node: AdfNode): string => `${node.text ?? ""}${childrenOf(node).map(plain).join("")}`;

const itemOf = (item: AdfNode): ListItem => {
  const parts = childrenOf(item);
  const children = parts.every(({ type }) => INLINE.has(type)) ? paragraphOf(inlines(parts)) : blocks(parts);
  return {
    type: "listItem",
    // A list that does not begin at 1 would go on with the text above it.
    spread: children.some((child) => child.type === "list" && (child.start ?? 1) !== 1),
    ...(item.type === "taskItem" ? { checked: attribute(item, "state") === "DONE" } : {}),
    children: [...children],
  };
};
const listOf = (node: AdfNode): List => {
  const items: Array<ListItem> = [];
  for (const item of childrenOf(node)) {
    const last = items.at(-1);
    if (item.type === node.type && last !== undefined) {
      // Lists of tasks have the lists in them beside their items.
      last.children.push(listOf(item));
    } else {
      items.push(itemOf(item));
    }
  }
  const isOrdered = node.type === "orderedList";
  return {
    type: "list",
    ordered: isOrdered,
    ...(isOrdered ? { start: count(node, "order", 1) } : {}),
    spread: false,
    children: items,
  };
};

/** All of a cell in one line, as Markdown has no other cells. */
const cellOf = (nodes: ReadonlyArray<AdfNode>): ReadonlyArray<PhrasingContent> =>
  nodes.flatMap((node, index) => {
    const parts = childrenOf(node);
    const isLine = INLINE.has(node.type) || parts.some(({ type }) => INLINE.has(type));
    return [...(index === 0 ? [] : [textOf(" ")]), ...(isLine || parts.length === 0 ? inlines([node]) : cellOf(parts))];
  });

const MACROS = new Set(["extension", "bodiedExtension", "multiBodiedExtension"]);

const block = (node: AdfNode): ReadonlyArray<BlockContent> => {
  const parts = childrenOf(node);
  if (MACROS.has(node.type)) {
    return [...paragraphOf([notShown("macro", attribute(node, "extensionKey"))]), ...blocks(parts)];
  }
  switch (node.type) {
    case "paragraph":
      return paragraphOf(inlines(parts));
    case "heading":
      return [headingOf(count(node, "level", 1), inlines(parts))];
    case "bulletList":
    case "decisionList":
    case "orderedList":
    case "taskList":
      return [listOf(node)];
    case "codeBlock":
      return [{ type: "code", lang: attribute(node, "language") ?? null, value: plain(node) }];
    case "blockquote":
    case "panel":
      return [{ type: "blockquote", children: [...blocks(parts)] }];
    case "rule":
      return [{ type: "thematicBreak" }];
    case "table":
      return [tableOf(parts.map((row) => childrenOf(row).map((cell) => cellOf(childrenOf(cell)))))];
    case "media":
      return paragraphOf([attachment(node)]);
    default: {
      // Where text stands beside it, something that is not known stands in the line too.
      if (INLINE.has(node.type) || parts.some(({ type }) => INLINE.has(type))) {
        return paragraphOf(inlines([node]));
      }
      const own = ownWords(node);
      if (parts.length === 0 && own.length === 0) {
        return paragraphOf([notShown(node.type, undefined)]);
      }
      return [
        ...paragraphOf(parts.length === 0 ? own : marked(own, (children) => ({ type: "strong", children }))),
        ...blocks(parts),
      ];
    }
  }
};
const blocks = (nodes: ReadonlyArray<AdfNode>): ReadonlyArray<BlockContent> => nodes.flatMap(block);

/** All texts in something that is not written as it should be. */
const textsIn = (value: Schema.Json): ReadonlyArray<string> => {
  if (typeof value !== "object" || value === null) {
    return [];
  }
  if (Array.isArray(value)) {
    return value.flatMap(textsIn);
  }
  return Object.entries(value).flatMap(([name, inner]) =>
    name === "text" && typeof inner === "string" ? [inner] : textsIn(inner),
  );
};

/** A part of a document that stands by itself. */
export const nodeToMarkdown = (node: AdfNode): string => writeMarkdown(block(node));

/** What is written in Jira Cloud, as Markdown. What Markdown has nothing for is there without its looks. */
export function adfToMarkdown(document: Schema.Json): string {
  const root = readAdf(document);
  return writeMarkdown(
    root === undefined ? textsIn(document).flatMap((text) => paragraphOf([textOf(text)])) : blocks(childrenOf(root)),
  );
}
