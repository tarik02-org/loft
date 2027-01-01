import type { Citation, SpokenOf } from "@loft/domain/Citation";
import { piecesOf } from "@loft/domain/Mention";
import { comparable, quotedIn } from "@loft/domain/quotes";
import * as SearchWords from "@loft/utils/SearchWords";

import { shownText } from "../search/markdownText.ts";
import type { ShownText } from "../search/markdownText.ts";
import type { ItemText } from "./texts.ts";

const signs = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** A range that does not part what people see as one sign. */
function whole(text: string, { start, end }: SearchWords.TextRange): SearchWords.TextRange {
  const segments = signs.segment(text);
  const last = segments.containing(end - 1);
  return {
    start: segments.containing(start)?.index ?? start,
    end: last === undefined ? end : last.index + last.segment.length,
  };
}

/** A text as people read it, and as it is written: whoever quotes Markdown may leave its signs out, or keep them. */
const readings = ({ text, isMarkdown }: Pick<ItemText, "text" | "isMarkdown">): ReadonlyArray<ShownText | undefined> =>
  isMarkdown ? [shownText(text), undefined] : [undefined];

/** Spaces and what Markdown writes before the first word: headings, quotes, lists, emphasis, code. */
const BEFORE = /^(?:[\s#>*_+~`-]|(?:\d+[.)](?=\s)))*$/;

export interface FoundRange extends SearchWords.TextRange {
  /** Whether nothing visible precedes this match in the text. */
  readonly atStart: boolean;
}

/** Texts are read as they are compared once, however many quotes are looked for in them. */
export function makeSearched(given: Pick<ItemText, "text" | "isMarkdown">) {
  const { text } = given;
  const source = comparable(text);
  let read: ReadonlyArray<{ readonly shown: ShownText | undefined; readonly folded: typeof source }> | undefined;
  return (quote: string, options: { readonly wholeWords: boolean }): ReadonlyArray<FoundRange> => {
    // Parsing takes long, so it is done only where the quote may be.
    if (!source.text.includes(SearchWords.longestWord(comparable(quote).text))) {
      return [];
    }
    read ??= readings(given).map((shown) => ({
      shown,
      folded: shown === undefined ? source : comparable(shown.text),
    }));
    for (const { shown, folded } of read) {
      const found = quotedIn(folded, quote, options);
      if (found.length > 0) {
        return found.map(({ start, end }) => {
          const range = whole(
            text,
            shown === undefined ? { start, end } : { start: shown.starts[start] ?? 0, end: shown.ends[end - 1] ?? 0 },
          );
          const prefix = shown === undefined ? text.slice(0, range.start) : shown.text.slice(0, start);
          return { start: range.start, end: range.end, atStart: BEFORE.test(prefix) };
        });
      }
    }
    return [];
  };
}

/** A plain text with names in the places of links to files and captures, and where these are. */
export function namedIn(text: string): Pick<Citation, "words"> & { readonly spokenOf: ReadonlyArray<SpokenOf> } {
  let words = "";
  const spokenOf: Array<SpokenOf> = [];
  for (const { text: piece, mention } of piecesOf(text)) {
    const isOne = mention?.plugin === undefined && (mention?.kind === "attachment" || mention?.kind === "capture");
    if (isOne) {
      spokenOf.push({
        kind: mention.kind,
        id: mention.id,
        start: words.length,
        end: words.length + mention.label.length,
      });
    }
    words += isOne ? mention.label : piece;
  }
  return { words, spokenOf };
}

/** The files and captures that a text in Markdown speaks of within a range, by their places in what is shown of that. */
export function attachedAt(text: string, { start, end }: SearchWords.TextRange): ReadonlyArray<SpokenOf> {
  const words = shownAt({ text, isMarkdown: true }, { start, end })?.words ?? "";
  const shown = shownText(text);
  const from = shown.text.indexOf(
    words,
    shown.starts.findIndex((at) => at >= start),
  );
  let at = 0;
  return piecesOf(text).flatMap(({ text: piece, mention }) => {
    const link = { start: at, end: at + piece.length };
    at = link.end;
    if (
      mention?.plugin !== undefined ||
      (mention?.kind !== "attachment" && mention?.kind !== "capture") ||
      link.start < start ||
      link.end > end
    ) {
      return [];
    }
    const isIn = (place: number) => place >= link.start && place < link.end;
    const [first, last] = [shown.starts.findIndex(isIn), shown.starts.findLastIndex(isIn)];
    // The end of a paragraph is said to be where its last words are.
    const { length } = shown.text.slice(first, last + 1).trimEnd();
    return first === -1
      ? []
      : [{ kind: mention.kind, id: mention.id, start: first - from, end: first + length - from }];
  });
}

/** What is shown of a range, and which one it is of all that are the same; nothing if there is no such range. */
export function shownAt(
  { text, isMarkdown }: Pick<ItemText, "text" | "isMarkdown">,
  { start, end }: SearchWords.TextRange,
): { readonly words: string; readonly nth: number } | undefined {
  if (text === "" && start === 0 && end === 0) {
    // All of a message that has only files.
    return { words: "", nth: 0 };
  }
  if (start < 0 || end > text.length || start >= end) {
    return undefined;
  }
  const shown = isMarkdown ? shownText(text) : undefined;
  const first = shown === undefined ? start : shown.starts.findIndex((at) => at >= start);
  const last = shown === undefined ? end : shown.ends.findLastIndex((at) => at <= end) + 1;
  const all = shown?.text ?? text;
  if (first === -1 || last <= first) {
    // Only signs, such as those of a rule.
    return { words: text.slice(start, end), nth: 0 };
  }
  const words = all.slice(first, last).trim();
  const same = quotedIn(comparable(all), words, { wholeWords: false });
  return {
    words,
    nth: Math.max(
      0,
      same.findIndex((one) => one.end > first),
    ),
  };
}
