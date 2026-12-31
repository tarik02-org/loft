import type { Link, Nodes } from "mdast";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import type { RenderedMessage } from "telegram-md-entities";
import { unified } from "unified";

// The library escapes signs for Telegram in bare addresses too, where a backslash is a part of the address. So each goes
// as a link that says where it ends, and in which nothing is escaped.

const parser = unified().use(remarkParse).use(remarkGfm);

/** What the library puts a backslash before. One that the agent wrote in an address is `%5C` by now. */
const ESCAPED = /\\([!-/:-@[-`{-~])/g;
/** As the library writes a `<`, which ends an address: in its place a parser gets one that begins no tag. */
const LESS = "&lt;";
const LESS_HERE = "<\u2060\u2060\u2060";

/** What may stand in angle brackets. */
const IN_ANGLES = /^https?:[^\s<>\p{Cc}]*$/iu;
const SIGNS = /[!-/:-@[-`{-~]/g;
const codeOf = (sign: string) => sign.codePointAt(0) ?? 0;
/** Telegram reads the second part as it stands, and no escape of a bracket in the first. */
const labeled = (address: string, url: string): string =>
  `[${address.replaceAll(SIGNS, (sign) => `&#${codeOf(sign)};`)}](${url.replaceAll(
    /[()<>\\]/g,
    (sign) => `%${codeOf(sign).toString(16).toUpperCase()}`,
  )})`;
/** Behind these a bracket would be no link, or have the signs of bold words be none. */
const BEFORE_NO_BRACKET = /(?:\\|[\p{L}\p{N}][*_~]{1,3})$/u;

const wordsOf = ({ children: [first, ...more] }: Link): string | undefined =>
  first?.type === "text" && more.length === 0 ? first.value : undefined;

interface Read {
  readonly root: Nodes;
  /** With a link for each address that stood there bare. */
  readonly markdown: string;
  /** All that are shown as they are, in their order. */
  readonly addresses: ReadonlyArray<string>;
}
/** Takes what the library has written, for a rich message or an ordinary one. */
export const withLinks = (markdown: string, isRich: boolean): Read => {
  const source = markdown.replaceAll(LESS, LESS_HERE);
  const root = parser.parse(source);
  const addresses: Array<string> = [];
  let whole = "";
  let done = 0;
  const look = (node: Nodes): void => {
    if (node.type !== "link") {
      return "children" in node ? node.children.forEach(look) : undefined;
    }
    const words = wordsOf(node);
    if (words === undefined || !/^(?:https?:\/\/|www\.)/i.test(words)) {
      return undefined;
    }
    const [start, end] = [node.position?.start.offset, node.position?.end.offset];
    const isBare = start !== undefined && end !== undefined && !/[[<]/.test(source[start] ?? "");
    const address = isBare ? words.replaceAll(ESCAPED, "$1") : words;
    addresses.push(address);
    if (isBare) {
      const url = address === words ? node.url : node.url.replaceAll(ESCAPED, "$1");
      const isLeft = BEFORE_NO_BRACKET.test(source.slice(Math.max(0, start - 5), start));
      const link = IN_ANGLES.test(address)
        ? `<${address}>`
        : isRich || source[end] === "<"
          ? labeled(address, url)
          : address;
      whole += markdown.slice(done, start) + (isLeft ? address : link);
      done = end;
    }
    return undefined;
  };
  look(root);
  return { root, markdown: whole + markdown.slice(done), addresses };
};

/** Telegram refuses all of a message for one link that it does not take, as to `localhost`. */
const TAKEN = /^https?:\/\/[\p{L}\p{N}_-]+(?:\.[\p{L}\p{N}_-]+)+(?::\d{1,5})?(?=[/?#]|$)/iu;

/** Links over those addresses in which `@` begins a name, for as long as nothing else is there. */
export const linksOver = (
  { text, entities }: RenderedMessage,
  addresses: ReadonlyArray<string>,
): RenderedMessage["entities"] => {
  const isFree = (at: number) =>
    !entities.some(
      ({ type, offset, length }) => /^(?:code|pre|text_link)$/.test(type) && at >= offset && at < offset + length,
    );
  let from = 0;
  return addresses.flatMap((address) => {
    let offset = text.indexOf(address, from);
    while (offset !== -1 && !isFree(offset)) {
      offset = text.indexOf(address, offset + 1);
    }
    if (offset === -1) {
      return [];
    }
    from = offset + address.length;
    const url = /^www\./i.test(address) ? `http://${address}` : address;
    return /\W@\w/.test(address) && URL.canParse(url) && TAKEN.test(url)
      ? [{ type: "text_link" as const, offset, length: address.length, url }]
      : [];
  });
};
