import * as PosixPath from "@loft/utils/PosixPath";
import type { BlockContent, List, PhrasingContent } from "mdast";

import { addressOf, headingOf, marked, paragraphOf, notShown, tableOf, textOf, writeMarkdown } from "./markdown.ts";
import { isAttachment } from "./shownPicture.ts";

// Jira Data Center keeps texts in a markup of its own:
// https://jira.atlassian.com/secure/WikiRendererHelpAction.jspa?section=all

/** Stands for something that is read already, by its number, so that nothing in it is read as markup. */
const READ = /\u0000(\d+)\u0000/g; // oxlint-disable-line no-control-regex -- Texts cannot have it.

/** Parts of a text that are read already, and what is in their place meanwhile. */
const makeRead = <Node>() => {
  const all: Array<ReadonlyArray<Node>> = [];
  return {
    keep: (...nodes: ReadonlyArray<Node>): string => `\u0000${all.push(nodes) - 1}\u0000`,
    /** The nodes of a text, with what `rest` makes of all between them. */
    in: (text: string, rest: (between: string) => ReadonlyArray<Node>): ReadonlyArray<Node> =>
      text.split(READ).flatMap((part, index) => (index % 2 === 1 ? (all[Number(part)] ?? []) : rest(part))),
  };
};

const SIGNS = "{}[]*_+^~|!#-";
/** Signs that are none, as a `\` is before them: held as characters that no text has, so that nothing takes them for one. */
const FIRST_HELD = 0xfdd0;
const HELD = /[\uFDD0-\uFDDC]/g;
/** Two of them end a line, and what comes then may be markup. */
const NO_SIGN = /\\[}[\]*_+^~!#-]|(?<!\\)\\[{|]/g;
const hold = (text: string): string =>
  text.replaceAll(NO_SIGN, ([, sign = ""]) => String.fromCodePoint(FIRST_HELD + SIGNS.indexOf(sign)));
const released = (text: string): string =>
  text.replaceAll(HELD, (held) => SIGNS.charAt((held.codePointAt(0) ?? FIRST_HELD) - FIRST_HELD));
/** In code only braces need one, and any other is part of it. */
const releasedInCode = (text: string): string =>
  text.replaceAll(HELD, (held) => {
    const sign = released(held);
    return /[{}]/.test(sign) ? sign : `\\${sign}`;
  });

/** `{code:java|title=A.java}`: the language is the only one without a name. */
const languageOf = (parameters: string): string | null => {
  const [first = ""] = parameters.split("|");
  return first === "" || first === "none" || first.includes("=") ? null : first;
};

/** A sign in braces counts everywhere. Without them, within a word or beside a space, it is only itself. */
const between = (name: string, sign: string) =>
  String.raw`(?<!\\)\{${sign}\}(?=\S)(?<${name}Braced>[^\n]*?\S)\{${sign}\}|(?<![\p{L}\p{N}\\{])${sign}(?=[^\s}])(?<${name}>[^\n]*?[^\s{])${sign}(?![\p{L}\p{N}}])`;
const MARKED = new RegExp(
  [
    between("strong", String.raw`\*`),
    between("emphasis", "_"),
    between("delete", "-"),
    between("ins", String.raw`\+`),
  ].join("|"),
  "gu",
);
const MARKS = ["strong", "emphasis", "delete"] as const;

const CODE = /\{\{(.+?)\}\}/g;
const ESCAPED = /\\([{}[\]*_+^~|!#-]|h[1-6]\.|bq\.)/g;
const LINK = /\[(?:([^\]|\n]*)\|)?([^\]|\n]+)(?:\|[^\]\n]*)?\]/g;
const IMAGE = /!([^\s!|][^!|\n]*)(?:\|[^!\n]*)?!/g;
/** It may have signs in it. */
const ADDRESS = /https?:\/\/[^\s|\]\u0000\uFDD0-\uFDDC]+/g; // oxlint-disable-line no-control-regex -- What is read already ends it.

/** Words without signs. `\\\\` ends a line. */
const wordsIn = (text: string): ReadonlyArray<PhrasingContent> =>
  text
    .split(/(\\\\)(?:\s+|$)/)
    .flatMap((part) => (part === "" ? [] : [part === "\\\\" ? { type: "break" } : textOf(released(part))]));

/** What stands in a line. */
const inline = (line: string): ReadonlyArray<PhrasingContent> => {
  const read = makeRead<PhrasingContent>();
  /** Signs and the ends of lines, which may be around what is read already. */
  const rest = (text: string): ReadonlyArray<PhrasingContent> => {
    const nodes: Array<PhrasingContent> = [];
    let at = 0;
    const plain = (end: number) => {
      nodes.push(...read.in(text.slice(at, end), wordsIn));
    };
    for (const { 0: whole, index, groups = {} } of text.matchAll(MARKED)) {
      plain(index);
      at = index + whole.length;
      const inside = (name: string) => groups[`${name}Braced`] ?? groups[name];
      const type = MARKS.find((name) => inside(name) !== undefined);
      const children = rest(inside(type ?? "ins") ?? "");
      nodes.push(...(type === undefined ? children : marked(children, (core) => ({ type, children: core }))));
    }
    plain(text.length);
    return nodes;
  };
  return rest(
    line
      .replaceAll(CODE, (_, code: string) => read.keep({ type: "inlineCode", value: releasedInCode(code) }))
      .replaceAll(ESCAPED, (_, sign: string) => read.keep(textOf(sign)))
      .replaceAll(IMAGE, (_, written: string) => {
        const name = released(written);
        return read.keep(
          isAttachment(name) ? { type: "image", url: name, alt: PosixPath.name(name) } : notShown("image", name),
        );
      })
      .replaceAll(LINK, (whole, words: string | undefined, to: string) => {
        const target = released(to);
        if (/^(?:https?:|mailto:)/.test(target)) {
          return words === undefined
            ? read.keep(addressOf(target))
            : read.keep({ type: "link", url: target, children: [...rest(words)] });
        }
        // Somebody, or a file.
        return target.startsWith("~")
          ? read.keep(textOf(`@${target.slice(1)}`))
          : target.startsWith("^")
            ? read.keep(textOf(target.slice(1)))
            : whole;
      })
      .replaceAll(ADDRESS, (address) => read.keep(addressOf(address))),
  );
};

/** A `|` in a link is none of the table. */
const cellsOf = (row: string): ReadonlyArray<ReadonlyArray<PhrasingContent>> =>
  row
    .trim()
    .replace(/^\|\|?/, "")
    .replace(/\|\|?$/, "")
    .split(/\|\|?(?![^[\]]*\])/)
    .map((cell) => inline(cell.trim()));

const ROW = /^\s*\|.*\|\s*$/;
const ITEM = /^\s*([*#]+|-)\s+(.*)$/;
const HEADING = /^\s*h([1-6])\.\s*(.*)$/;
const QUOTE = /^\s*bq\.\s*(.*)$/;
const RULE = /^\s*-{4,}\s*$/;

/** The lines from one on that are like it. */
const run = (lines: ReadonlyArray<string>, like: RegExp): ReadonlyArray<string> => {
  const end = lines.findIndex((line) => !like.test(line));
  return end === -1 ? lines : lines.slice(0, end);
};

const table = (rows: ReadonlyArray<string>): BlockContent =>
  // Markdown has no table without a head.
  tableOf([...(rows[0]?.trim().startsWith("||") === true ? [] : [[]]), ...rows.map(cellsOf)]);

/** The lines of a paragraph: none of those that are something else. */
const TEXT = /^(?!\s*(?:$|\|.*\|\s*$|h[1-6]\.|bq\.|-{4,}\s*$|(?:[*#]+|-)\s))/;

const ITEM_OR_TEXT = new RegExp(`${ITEM.source}|${TEXT.source}`);

const paragraphIn = (lines: ReadonlyArray<string>) =>
  paragraphOf(lines.flatMap((line, index) => [...(index === 0 ? [] : [textOf("\n")]), ...inline(line.trim())]));

interface Item {
  /** A sign for each list that it is in, the outermost first. */
  readonly signs: string;
  /** Its own line, and those below that go on with it. */
  readonly lines: ReadonlyArray<string>;
}
const itemsIn = (lines: ReadonlyArray<string>): ReadonlyArray<Item> =>
  lines.flatMap((line, index) => {
    const [, signs, text = ""] = ITEM.exec(line) ?? [];
    return signs === undefined ? [] : [{ signs, lines: [text, ...run(lines.slice(index + 1), TEXT)] }];
  });

/** The lists that items make. A change of the sign begins another one, and a level that nobody is at is none. */
const lists = (items: ReadonlyArray<Item>): ReadonlyArray<List> => {
  const depth = Math.min(...items.map(({ signs }) => signs.length));
  const [first] = items;
  if (first === undefined) {
    return [];
  }
  const isOrdered = ({ signs }: Item) => signs[depth - 1] === "#";
  const end = items.findIndex((item) => isOrdered(item) !== isOrdered(first));
  const own = end === -1 ? items : items.slice(0, end);
  const starts = own.flatMap(({ signs }, index) => (index === 0 || signs.length === depth ? [index] : []));
  return [
    {
      type: "list",
      ordered: isOrdered(first),
      spread: false,
      children: starts.map((start, index) => ({
        type: "listItem",
        spread: false,
        children: [...paragraphIn(own[start]?.lines ?? []), ...lists(own.slice(start + 1, starts[index + 1]))],
      })),
    },
    ...lists(items.slice(own.length)),
  ];
};

/** What the first lines are, and how many of them. */
const blockAt = (lines: ReadonlyArray<string>, first: string): readonly [number, ReadonlyArray<BlockContent>] => {
  if (ROW.test(first)) {
    const rows = run(lines, ROW);
    return [rows.length, [table(rows)]];
  }
  if (RULE.test(first)) {
    return [1, [{ type: "thematicBreak" }]];
  }
  if (ITEM.test(first)) {
    const items = run(lines, ITEM_OR_TEXT);
    return [items.length, lists(itemsIn(items))];
  }
  const [, level, title = ""] = HEADING.exec(first) ?? [];
  if (level !== undefined) {
    return [1, [headingOf(Number(level), inline(title))]];
  }
  const [, quote] = QUOTE.exec(first) ?? [];
  if (quote !== undefined) {
    return [1, [{ type: "blockquote", children: [...paragraphOf(inline(quote))] }]];
  }
  const text = run(lines, TEXT);
  return [Math.max(1, text.length), paragraphIn(text)];
};

const blocksIn = (lines: ReadonlyArray<string>): ReadonlyArray<BlockContent> => {
  const blocks: Array<BlockContent> = [];
  for (let at = 0; at < lines.length;) {
    const [count, found] = blockAt(lines.slice(at), lines[at] ?? "");
    blocks.push(...found);
    at += count;
  }
  return blocks;
};

/** Markdown for a text of Jira Data Center. Markup that is not known stays as it was written. */
export function wikiToMarkdown(wiki: string): string {
  const read = makeRead<BlockContent>();
  const blocks = (text: string): ReadonlyArray<BlockContent> =>
    read.in(
      text
        .replaceAll(
          /\{(panel|quote)(?::([^}]*))?\}(.*?)\{\1\}/gs,
          (_, _kind: string, parameters: string | undefined, inner: string) => {
            const title = /(?:^|\|)\s*title=([^|]*)/.exec(parameters ?? "")?.[1]?.trim() ?? "";
            return read.keep({
              type: "blockquote",
              children: [...blocks(title === "" ? inner : `*${title}*\n\n${inner}`)],
            });
          },
        )
        .replaceAll(/\{color(?::[^}]*)?\}/g, ""),
      (rest) => blocksIn(rest.split("\n")),
    );
  return writeMarkdown(
    blocks(
      hold(
        wiki
          .replaceAll(/\r\n?/g, "\n")
          .replaceAll(/[\u0000\uFDD0-\uFDDC]/g, "") // oxlint-disable-line no-control-regex -- They are used here.
          .replaceAll(
            /(?<!\{)\{(code|noformat)(?::([^}]*))?\}(.*?)\{\1\}(?!\})/gs,
            (_, _kind: string, parameters: string | undefined, code: string) =>
              read.keep({
                type: "code",
                lang: languageOf(parameters ?? ""),
                value: code.replace(/^[ \t]*\n/, "").trimEnd(),
              }),
          ),
      ),
    ),
  );
}
