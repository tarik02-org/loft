import { parseMentionHref, withoutSign } from "@loft/domain/Mention";
import type { Nodes } from "mdast";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";

const parser = unified().use(remarkParse).use(remarkGfm);

const INLINE = new Set(["text", "inlineCode", "emphasis", "strong", "delete", "link", "linkReference"]);
/** Without any of these, a text is the same as it is drawn. */
const SIGNS = /[\\`*_~[\]<>#|&:!]|^\s*(?:[-+>=]|\d+[.)])|\n/m;

/** Some of what is shown, and where in the source it is written; the end of a block is written nowhere. */
interface Piece {
  readonly text: string;
  /** It is in the source in another form, so all of it is where that is. */
  readonly isEncoded?: true;
  readonly start?: number;
  readonly end?: number;
}

function piecesOf(node: Nodes, lineBreaks: boolean): ReadonlyArray<Piece> {
  const end = INLINE.has(node.type) ? [] : [{ text: "\n" }];
  if (!("children" in node)) {
    const { start: from, end: to } = node.position ?? {};
    const value = "value" in node ? node.value : "";
    const text = node.type === "text" && !lineBreaks ? value.replaceAll("\n", " ") : value;
    return [{ text, start: from?.offset ?? 0, end: to?.offset ?? 0 }, ...end];
  }
  const [first, ...others] = node.children.flatMap((child) => piecesOf(child, lineBreaks));
  if (first === undefined) {
    return end;
  }
  // A link to something of Loft is drawn without its sign.
  const isOfLoft = node.type === "link" && node.url.startsWith("loft:");
  const target = isOfLoft ? parseMentionHref(node.url) : undefined;
  const comment = target?.plugin === undefined ? target?.comment : undefined;
  const { start: from, end: to } = node.position ?? {};
  return [
    isOfLoft ? { ...first, text: withoutSign(first.text) } : first,
    ...others,
    ...(comment === undefined || comment === ""
      ? []
      : [{ text: ` ${comment}`, isEncoded: true as const, start: from?.offset ?? 0, end: to?.offset ?? 0 }]),
    ...end,
  ];
}

/**
 * What the app shows of a text in Markdown, with a line for each block. With `lineBreaks`, lines end as they were typed;
 * otherwise those of a paragraph run on.
 */
export const markdownText = (markdown: string, { lineBreaks }: { readonly lineBreaks: boolean }): string =>
  SIGNS.test(markdown)
    ? piecesOf(parser.parse(markdown), lineBreaks)
        .map(({ text }) => text)
        .join("")
    : markdown;

interface LinkToWords {
  readonly href: string;
  /** What it is called, as that is written. */
  readonly label: string;
  /** Where it is written. */
  readonly start: number;
  readonly end: number;
  /** Whether there is nothing else in its paragraph but others such. */
  readonly isAlone: boolean;
}

/** Whether there may be such links, which is known without reading all of it. */
export const mayQuote = (markdown: string): boolean => markdown.includes("](loft:message/");

const isLink = (node: Nodes) => node.type === "link" && node.url.startsWith("loft:message/");

/** The links in a text to what was said somewhere: `[@…](loft:message/…)`. In code there are none. */
export function linksToWords(markdown: string): ReadonlyArray<LinkToWords> {
  const found: Array<LinkToWords> = [];
  const read = (node: Nodes, isAlone: boolean) => {
    const { start: from, end: to } = node.position ?? {};
    if (node.type === "link" && isLink(node)) {
      const [start, end] = [from?.offset ?? 0, to?.offset ?? 0];
      const label = markdown
        .slice(start, end)
        .replace(/^\[@?/, "")
        .replace(/\]\([^()]*\)$/, "");
      found.push({ href: node.url, label, start, end, isAlone });
    } else if ("children" in node) {
      const areAlone =
        node.type === "paragraph" &&
        node.children.every((child) => isLink(child) || (child.type === "text" && child.value.trim() === ""));
      for (const child of node.children) {
        read(child, areAlone);
      }
    }
  };
  if (mayQuote(markdown)) {
    read(parser.parse(markdown), false);
  }
  return found;
}

/** A text as it is shown, and for each of its characters the place in the source that it is written at. */
export interface ShownText {
  readonly text: string;
  readonly starts: ReadonlyArray<number>;
  readonly ends: ReadonlyArray<number>;
}

const ENTITY = /&(?:#\d+|#x[\da-f]+|[a-z][a-z\d]*);/iy;

/**
 * Where each character of a piece is written. The source has the same ones in the same order, with others between them:
 * signs, backslashes, and what a line begins with in a quote or a list.
 */
function placesIn(source: string, { text, isEncoded, start = 0, end = 0 }: Piece): Omit<ShownText, "text"> {
  if (isEncoded === true) {
    return {
      starts: Array.from({ length: text.length }, () => start),
      ends: Array.from({ length: text.length }, () => end),
    };
  }
  const starts: number[] = [];
  const ends: number[] = [];
  let at = start;
  for (let index = 0; index < text.length; index += 1) {
    ENTITY.lastIndex = at;
    const [entity] = ENTITY.exec(source) ?? [];
    if (entity !== undefined && !text.startsWith(entity, index)) {
      const units = String.fromCodePoint(text.codePointAt(index) ?? 0).length;
      for (let unit = 0; unit < units; unit += 1) {
        starts.push(at);
        ends.push(at + entity.length);
      }
      index += units - 1;
      at += entity.length;
    } else {
      const found = source.indexOf(text.charAt(index), at);
      at = found === -1 || found >= end ? Math.min(at, end - 1) : found;
      starts.push(at);
      at += 1;
      ends.push(at);
    }
  }
  return { starts, ends };
}

export function shownText(markdown: string): ShownText {
  const pieces = SIGNS.test(markdown)
    ? piecesOf(parser.parse(markdown), true)
    : [{ text: markdown, start: 0, end: markdown.length }];
  const starts: number[] = [];
  const ends: number[] = [];
  for (const piece of pieces) {
    const last = ends.at(-1) ?? 0;
    const places = piece.start === undefined ? { starts: [last], ends: [last] } : placesIn(markdown, piece);
    for (const [index, start] of places.starts.entries()) {
      starts.push(start);
      ends.push(places.ends[index] ?? start);
    }
  }
  return { text: pieces.map(({ text }) => text).join(""), starts, ends };
}
