import * as PercentCode from "@loft/utils/PercentCode";
import type { Nodes } from "mdast";
import * as Option from "effect/Option";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";

const parser = unified().use(remarkParse).use(remarkGfm);

/** An address in a text, and where it stands. */
interface Place {
  readonly address: string;
  readonly start: number;
}

const IMG = /<img\b[^>]*?\ssrc\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
/** What HTML shows or leads to, as in a `<picture>` with one for the dark. */
const IN_HTML = /\b(?:src|srcset|href)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;

const placesIn = (text: string, node: Nodes): ReadonlyArray<Place> => {
  const from = node.position?.start.offset ?? 0;
  const source = text.slice(from, node.position?.end.offset ?? from);
  if (node.type === "html") {
    return Array.from(source.matchAll(IN_HTML), ({ 0: whole, 1: double, 2: single, index }) => {
      const address = double ?? single ?? "";
      return { address, start: from + index + whole.length - 1 - address.length };
    });
  }
  const inside = "children" in node ? node.children.flatMap((child) => placesIn(text, child)) : [];
  if (!("url" in node) || node.url === "") {
    return inside;
  }
  // What the picture is called may have the same words in it, and a link has its picture before its address.
  const opens = source.lastIndexOf(node.type === "definition" ? "]:" : "](");
  const at = opens === -1 ? -1 : source.indexOf(node.url, opens);
  return at === -1 ? inside : [...inside, { address: node.url, start: from + at }];
};

const decoded = (address: string) => Option.getOrElse(PercentCode.decode(address), () => address);

/**
 * A text in Markdown with other addresses, where `addressOf` has one for what stands there. What is written as code stays
 * as it is.
 */
export function withAddresses(text: string, addressOf: (path: string) => string | undefined): string {
  let [result, at] = ["", 0];
  for (const { address, start } of placesIn(text, parser.parse(text)).toSorted(
    (one, other) => one.start - other.start,
  )) {
    const other = addressOf(address) ?? addressOf(decoded(address));
    if (other !== undefined) {
      result += text.slice(at, start) + other;
      at = start + address.length;
    }
  }
  return result + text.slice(at);
}

const picturesOf = (node: Nodes): ReadonlyArray<string> => {
  if (node.type === "image") {
    return [node.url];
  }
  if (node.type === "html") {
    return Array.from(node.value.matchAll(IMG), ({ 1: double, 2: single }) => double ?? single ?? "");
  }
  return node.type !== "blockquote" && "children" in node ? node.children.flatMap(picturesOf) : [];
};

/** The addresses of pictures that a text shows itself, and not in what it quotes or has as code. */
export const picturesIn = (text: string): ReadonlyArray<string> => picturesOf(parser.parse(text)).map(decoded);

/** Those of these paths that a text shows or leads to. */
export function pathsIn(text: string, paths: ReadonlyArray<string>): ReadonlySet<string> {
  const found = new Set<string>();
  withAddresses(text, (path) => {
    if (paths.includes(path)) {
      found.add(path);
    }
    return undefined;
  });
  return found;
}
