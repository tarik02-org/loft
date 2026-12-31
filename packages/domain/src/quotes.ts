import type { TextRange } from "@loft/utils/SearchWords";

// How a quote is compared with the text it is from: whoever quotes may use other spaces, lines, quotation marks,
// dashes and capital letters. The search has its own rules, in `SearchWords`: there, lines and signs count.

/** A text as quotes are compared with it, and where each of its characters is in the text itself. */
interface Comparable {
  readonly text: string;
  readonly starts: ReadonlyArray<number>;
  readonly ends: ReadonlyArray<number>;
}

/** A letter with the marks that belong to it. */
const LETTERS = /\P{M}\p{M}*|\p{M}+/gu;
const IGNORED = /\p{Default_Ignorable_Code_Point}/gu;

const foldedSign = (sign: string): string =>
  sign
    .normalize("NFC")
    .replace("İ", "i")
    .toLowerCase()
    .replace("ς", "σ")
    .replace(/["'`´ʼ‘’‚‛“”„‟«»‹›]/, "'")
    .replace(/[‐‑‒–—―−]/, "-")
    .replace("…", "...")
    .replace(IGNORED, "");

export function comparable(text: string): Comparable {
  let folded = "";
  const starts: number[] = [];
  const ends: number[] = [];
  for (const { 0: sign, index } of text.matchAll(LETTERS)) {
    const isSpace = /^\s/.test(sign);
    const written = isSpace ? (folded === "" || folded.endsWith(" ") ? "" : " ") : foldedSign(sign);
    folded += written;
    for (let count = 0; count < written.length; count += 1) {
      starts.push(index);
      ends.push(index + sign.length);
    }
  }
  return { text: folded, starts, ends };
}

const WITHIN_WORD = /^[\p{L}\p{N}\p{M}]{2}$/u;

/** Where a quote is in a text, from its beginning to its end. With `wholeWords` it does not begin or end within one. */
export function quotedIn(
  within: Comparable,
  quote: string,
  { wholeWords }: { readonly wholeWords: boolean },
): ReadonlyArray<TextRange> {
  const wanted = comparable(quote).text.trim();
  const found: TextRange[] = [];
  if (wanted === "") {
    return found;
  }
  const { text, starts, ends } = within;
  for (let at = text.indexOf(wanted); at !== -1; at = text.indexOf(wanted, at + wanted.length)) {
    const end = at + wanted.length;
    const isCut = WITHIN_WORD.test(text.slice(at - 1, at + 1)) || WITHIN_WORD.test(text.slice(end - 1, end + 1));
    if (!wholeWords || !isCut) {
      found.push({ start: starts[at] ?? 0, end: ends[end - 1] ?? 0 });
    }
  }
  return found;
}

/** Who said it, before the words, as agents write it. */
const SAID = /(?:the )?(?:user|person|owner)(?:'s (?:own )?words)?(?: (?:said|says|wrote|writes|asked))?/;

/** Whether a reason says something besides the words that it quotes. */
export function saysMore(reason: string, words: string): boolean {
  const rest = comparable(reason).text.replace(comparable(words).text.trim(), " ").trim();
  return /[\p{L}\p{N}]/u.test(rest.replace(SAID, ""));
}
