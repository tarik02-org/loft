import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Yaml from "effect/encoding/Yaml";

// What Markdown files say of themselves at their top, in YAML between two lines. Effect's reader says what it means, and
// what is shown is what stands in the file: a date, a number or an empty value is not to look like something else.

type FrontmatterValue =
  | { readonly _tag: "Text"; readonly text: string }
  | { readonly _tag: "List"; readonly items: ReadonlyArray<string> }
  /** Anything else, as it is written. */
  | { readonly _tag: "Yaml"; readonly source: string };

interface FrontmatterEntry {
  readonly key: string;
  /** Its line in the file, counted from one. */
  readonly line: number;
  readonly value: FrontmatterValue;
}

interface Frontmatter {
  readonly entries: ReadonlyArray<FrontmatterEntry>;
  /** Where in the file the text after it begins. */
  readonly end: number;
}

const START = /^\uFEFF?---[ \t]*\r?\n/;
const END = /^(?:---|\.\.\.)[ \t]*(?:\r?\n|(?![\s\S]))/m;
/** No more is looked through for its end. */
const LONGEST = 64 * 1024;

/** A line that begins with a name, and no part of the value before it. */
const BEGINS = /^(?![\s#]|-(?:\s|$))/;
const NAMED = /^(?<name>"(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^"'].*?)[ \t]*:(?=[ \t]|$)(?<rest>.*)$/;
const COMMENT = /(?:^|[ \t]+)#.*$/;
const ITEM = /^\s*-(?=[ \t]|$)(?<item>.*)$/;

const decodeMapping = Schema.decodeUnknownOption(Schema.Record(Schema.String, Schema.Unknown));
const isScalar = Schema.is(Schema.NullOr(Schema.Union([Schema.String, Schema.Finite, Schema.Boolean])));
const isScalars = Schema.is(
  Schema.NonEmptyArray(Schema.NullOr(Schema.Union([Schema.String, Schema.Finite, Schema.Boolean]))),
);

interface Block {
  readonly line: number;
  readonly name: string;
  /** Behind the name, and all lines until the next one. */
  readonly lines: ReadonlyArray<string>;
}

const nameOf = (written: string): string => {
  const isQuoted = /^["']/.test(written);
  const read = isQuoted ? Option.getOrUndefined(Result.getSuccess(Yaml.parse(written))) : written;
  return typeof read === "string" ? read : written;
};

/** The names at the top with what stands behind each; nothing if it is written in another way than one below the other. */
function blocksOf(yaml: string): ReadonlyArray<Block> | undefined {
  const blocks: Array<Block & { readonly lines: Array<string> }> = [];
  for (const [index, line] of yaml.split(/\r?\n/).entries()) {
    if (BEGINS.test(line) && line !== "") {
      const { name, rest = "" } = NAMED.exec(line)?.groups ?? {};
      if (name === undefined) {
        return undefined;
      }
      blocks.push({ line: index + 2, name: nameOf(name), lines: [rest] });
    } else {
      blocks.at(-1)?.lines.push(line);
    }
  }
  return blocks;
}

const isEmpty = (line: string) => line.trim() === "";

/** Without what stands before all lines alike, and without empty ones around them. */
function sourceOf([first = "", ...more]: ReadonlyArray<string>): string {
  const indents = more.filter((line) => !isEmpty(line)).map((line) => line.length - line.trimStart().length);
  const indent = indents.length === 0 ? 0 : Math.min(...indents);
  const lines = [...(isEmpty(first) ? [] : [first.trim()]), ...more.map((line) => line.slice(indent).trimEnd())];
  return lines.join("\n").replace(/^\n+|\n+$/g, "");
}

/** A value that is no text, in the signs that somebody wrote for it. */
const plainOf = (lines: ReadonlyArray<string>): string =>
  lines
    .map((line) => line.replace(COMMENT, "").trim())
    .filter((line) => line !== "")
    .join(" ");

/** The items of a list as they are written, if they can be told apart without reading YAML: as many as there are. */
function itemsOf(lines: ReadonlyArray<string>, count: number): ReadonlyArray<string> | undefined {
  const flow = /^\[(?<items>[^[\]{}"']*)\]$/.exec(plainOf(lines))?.groups?.["items"];
  const items =
    flow === undefined
      ? lines.filter((line) => plainOf([line]) !== "").map((line) => ITEM.exec(line)?.groups?.["item"])
      : flow.replace(/,\s*$/, "").split(",");
  const known = items.flatMap((item) => (item === undefined ? [] : [plainOf([item])]));
  return known.length === count && items.length === count ? known : undefined;
}

function shownOf(value: unknown, lines: ReadonlyArray<string>): FrontmatterValue {
  if (typeof value === "string") {
    // An empty one would look as if nothing was said.
    return { _tag: "Text", text: value.trim() === "" ? plainOf(lines) : value.replace(/\n+$/, "") };
  }
  if (isScalar(value)) {
    return { _tag: "Text", text: plainOf(lines) };
  }
  if (isScalars(value)) {
    const written = value.every((item) => typeof item === "string") ? value : itemsOf(lines, value.length);
    if (written !== undefined) {
      const items = value.map((item, index) => (typeof item === "string" ? item : (written[index] ?? "")));
      return { _tag: "List", items: items.map(String) };
    }
  }
  return { _tag: "Yaml", source: sourceOf(lines) };
}

/**
 * The frontmatter of a file; nothing where there is none, where it does not end, and where it is no mapping of names that
 * can be read. It is a part of the text then, and nothing of it is lost.
 */
export function frontmatterOf(text: string): Frontmatter | undefined {
  const start = START.exec(text)?.[0].length;
  if (start === undefined) {
    return undefined;
  }
  const rest = text.slice(start, start + LONGEST);
  const last = END.exec(rest);
  if (last === null) {
    return undefined;
  }
  const yaml = rest.slice(0, last.index);
  const mapping = Result.getSuccess(Yaml.parse(yaml)).pipe(Option.flatMap(decodeMapping), Option.getOrUndefined);
  const blocks = mapping === undefined ? undefined : blocksOf(yaml);
  if (
    mapping === undefined ||
    blocks === undefined ||
    blocks.length === 0 ||
    blocks.length !== Object.keys(mapping).length ||
    !blocks.every(({ name }) => Object.hasOwn(mapping, name))
  ) {
    return undefined;
  }
  return {
    entries: blocks.map(({ name, line, lines }) => ({ key: name, line, value: shownOf(mapping[name], lines) })),
    end: start + last.index + last[0].length,
  };
}
