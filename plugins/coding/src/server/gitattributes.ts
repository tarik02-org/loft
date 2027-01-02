import { ASKED } from "./folds.ts";
import type { Attributes } from "./folds.ts";

/** The most lines that count: each is compared with each file. */
const MOST_RULES = 1000;

type Glyph = "*" | ((glyph: string) => boolean);
type Segment = "**" | ReadonlyArray<Glyph>;

interface Rule {
  readonly segments: ReadonlyArray<Segment>;
  /** A pattern without a slash is about the name alone, in whatever folder. */
  readonly isOfName: boolean;
  readonly said: Attributes;
}

/**
 * Whether items are as the parts say, of which some stand for any number of them. It takes no longer than each of the
 * one with each of the other, whatever a stranger has written: a regular expression can take for ever.
 */
function fits<Item, Part>(
  items: ReadonlyArray<Item>,
  parts: ReadonlyArray<Part>,
  isMany: (part: Part) => boolean,
  isOne: (part: Part, item: Item) => boolean,
): boolean {
  let at = 0;
  let many = -1;
  let taken = 0;

  for (let index = 0; index < items.length;) {
    const [part] = parts.slice(at, at + 1);
    const [item] = items.slice(index, index + 1);

    if (part !== undefined && isMany(part)) {
      many = at;
      taken = index;
      at += 1;
    } else if (part !== undefined && item !== undefined && isOne(part, item)) {
      at += 1;
      index += 1;
    } else if (many !== -1) {
      taken += 1;
      index = taken;
      at = many + 1;
    } else {
      return false;
    }
  }

  return parts.slice(at).every(isMany);
}

/** The characters in `[a-z]` or `[!a-z]`, without the brackets. */
const choiceOf = (within: string): Glyph => {
  const isNot = /^[!^]/.test(within);
  const choices = [...(isNot ? within.slice(1) : within).matchAll(/\\?(.)(?:-\\?(.))?/gsu)].map(
    ([, first = "", last = first]) => ({ first, last }),
  );

  return (glyph) => choices.some(({ first, last }) => first <= glyph && glyph <= last) !== isNot;
};

const glyphsOf = (segment: string): ReadonlyArray<Glyph> =>
  [...segment.matchAll(/\*+|\?|\[([!^]?\]?[^\]]*)\]|\\?(.)/gsu)].map(([whole, within, letter]) => {
    if (within !== undefined) {
      return choiceOf(within);
    }

    return whole.startsWith("*") ? "*" : whole === "?" ? () => true : (glyph) => glyph === letter;
  });

const segmentsOf = (pattern: string): ReadonlyArray<Segment> => {
  const segments = pattern
    .replace(/^\//, "")
    .split("/")
    .map((segment): Segment => (segment === "**" ? "**" : glyphsOf(segment)));

  // What is in a folder, and not the folder.
  return segments.at(-1) === "**" ? [...segments, ["*"]] : segments;
};

const isName = (segment: Segment, name: string) =>
  segment !== "**" &&
  fits(
    Array.from(name),
    segment,
    (glyph) => glyph === "*",
    (glyph, letter) => glyph !== "*" && glyph(letter),
  );

const unquoted = (pattern: string) => pattern.replace(/^"(.*)"$/s, "$1").replaceAll(/\\(["\\])/g, "$1");

/** `-diff` takes an attribute away, and `!diff` all that was said of it before. */
const saidOf = (word: string): ReadonlyArray<readonly [string, string]> => {
  const [, sign = "", name = "", value] = /^([-!]?)([^=]+)(?:=(.*))?$/s.exec(word) ?? [];
  const said = sign === "-" ? "unset" : sign === "!" ? "unspecified" : (value ?? "set");

  return name === "binary" && said === "set"
    ? [
        [name, said],
        ["diff", "unset"],
      ]
    : [[name, said]];
};

const ruleOf = (line: string): ReadonlyArray<Rule> => {
  const [, pattern = "", rest = ""] = /^\s*("(?:[^"\\]|\\.)*"|[^\s"#]\S*)\s+(.*)$/s.exec(line) ?? [];
  const said = new Map(
    rest
      .trim()
      .split(/\s+/)
      .flatMap(saidOf)
      .filter(([name]) => ASKED.some((one) => one === name)),
  );

  // `[attr]` names several at once, and Git takes none that begins with `!`.
  return pattern === "" || said.size === 0 || /^(?:\[attr\]|!)/.test(pattern)
    ? []
    : [{ segments: segmentsOf(unquoted(pattern)), isOfName: !unquoted(pattern).includes("/"), said }];
};

/** What a `.gitattributes` at the top of a repository says of its files. Of several lines the last one counts. */
export const attributesIn = (text: string): ((path: string) => Attributes) => {
  const rules = text.split("\n").flatMap(ruleOf).slice(0, MOST_RULES);

  return (path) => {
    const names = path.split("/");

    const says = new Map<string, string>();

    for (const { segments, isOfName, said } of rules) {
      if (fits(isOfName ? names.slice(-1) : names, segments, (segment) => segment === "**", isName)) {
        for (const [attribute, value] of said) {
          says.set(attribute, value);
        }
      }
    }

    return says;
  };
};
