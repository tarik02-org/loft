import * as PercentCode from "./PercentCode.ts";
import * as Option from "effect/Option";

/** A file as somebody wrote it. */
export interface NamedFile {
  readonly name: string;
  readonly line?: number;
  /** A heading of it, as addresses name one: `#a-heading`. */
  readonly heading?: string;
  /** The environment it is in, by its name. */
  readonly at?: string;
  /** The folder it is told from. */
  readonly from?: string;
}

const SIGN = String.raw`[\p{L}\p{N}_@.+~-]`;
/** Names of folders may be such as `[id]` and `(app)`, where nothing else is around them. */
const LOOSE = String.raw`[\p{L}\p{N}_@.+~()[\]-]`;
const ENDING = String.raw`\.[A-Za-z][A-Za-z0-9]{0,9}`;
/** `:12`, `:12:5`, `:12-20`, `#L12`, `#L12-L20` and `(12,5)`. */
const LINE = String.raw`(?::(?<colon>\d+)(?:[:-]\d+)?|#L(?<hash>\d+)(?:-L?\d+)?|\((?<round>\d+),\d+\))`;

const WHOLE = new RegExp(`^(?<name>/?(?:${LOOSE}+/)*${LOOSE}*?${LOOSE}(?:${ENDING})?)${LINE}?$`, "u");
const IS_NAMED = new RegExp(`(?:^|/)${LOOSE}*${ENDING}$|/.*[^/.]$`, "u");
/** In other words there has to be more to tell it by: a folder, or a line. */
const WITHIN = new RegExp(
  `(?<![\\p{L}\\p{N}_@.+~/:-])(?<name>(?:/|(?:${SIGN}+/))(?:${SIGN}+/)*${SIGN}*${ENDING}|${SIGN}+${ENDING}(?=${LINE.replaceAll(/\?<\w+>/g, "?:")}))${LINE}?(?![\\p{L}\\p{N}_/])`,
  "gu",
);

const lineOf = ({ colon, hash, round }: Readonly<Record<string, string | undefined>>) => {
  const line = Number(colon ?? hash ?? round ?? 0);
  return line > 0 ? { line } : {};
};

/** What a whole text names, if it could be a file: `src/main.ts:12`. */
export function fileNamed(text: string): NamedFile | undefined {
  const { name, ...line } = WHOLE.exec(text)?.groups ?? {};
  return name === undefined || !IS_NAMED.test(name) ? undefined : { name, ...lineOf(line) };
}

const LINKED = new RegExp(`^(?<name>.+?)${LINE}?$`, "su");
/** What an address has after a path: one with a slash belongs to the path, as in `C#/main.cs`, and `#L12` is a line. */
const BEHIND = /(?:\?[\w-]+=[^#/]*)?(?:#(?!L\d)(?<heading>[^#/]*))?$/;
const decoded = (text: string) => Option.getOrElse(PercentCode.decode(text), () => text);
const isAddress = (href: string) => /^(?:[a-z][a-z0-9+.-]+:|\/\/|#|\?)/i.test(href);

/** The file that a link in a text leads to; nothing for an address. */
export function fileLinked(href: string): NamedFile | undefined {
  const path = href.replace(/^file:\/\/(?=\/)/, "");
  if (isAddress(path)) {
    return undefined;
  }
  const { heading = "" } = BEHIND.exec(path)?.groups ?? {};
  const { name, ...line } = LINKED.exec(decoded(path.replace(BEHIND, "")))?.groups ?? {};
  return name === undefined || name.endsWith("/")
    ? undefined
    : { name, ...lineOf(line), ...(heading === "" ? {} : { heading: decoded(heading) }) };
}

interface Piece {
  readonly text: string;
  readonly start: number;
  readonly file: NamedFile | undefined;
}

/** A text in pieces, of which some may name files: `src/main.ts:12:5 - error`. */
export function piecesOf(text: string): ReadonlyArray<Piece> {
  const pieces: Piece[] = [];
  let end = 0;
  const plain = (to: number) => {
    if (to > end) {
      pieces.push({ text: text.slice(end, to), start: end, file: undefined });
    }
  };
  for (const { 0: found, index, groups = {} } of text.matchAll(WITHIN)) {
    const { name = found, ...line } = groups;
    plain(index);
    pieces.push({ text: found, start: index, file: { name, ...lineOf(line) } });
    end = index + found.length;
  }
  plain(text.length);
  return pieces;
}
