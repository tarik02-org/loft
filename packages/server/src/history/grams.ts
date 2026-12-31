import * as SearchWords from "@loft/utils/SearchWords";

// PostgreSQL's own trigrams are an extension that not every server has, and what they are cut by depends on its locale:
// with "C" they drop all that is not ASCII. So they are cut here, and the database only compares numbers.

/** 32 bits of FNV-1a. Two that are the same by chance cost a look at a text, as each that fits is compared itself. */
const hashOf = (...codes: ReadonlyArray<number>): number => {
  let hash = 0x811c9dc5;
  for (const code of codes) {
    hash = Math.imul(hash ^ code, 0x01000193) ^ (hash >>> 15);
  }
  return hash | 0;
};

const codesOf = (text: string): ReadonlyArray<number> => Array.from(text, (sign) => sign.codePointAt(0) ?? 0);
const isSpace = (code: number | undefined): boolean =>
  code === undefined || code === 32 || (code >= 9 && code <= 13) || code === 160;
/** Of a word, for all that is folded: letters and digits, and whatever is not ASCII. */
const isOfWord = (code: number | undefined): boolean =>
  code !== undefined && (code > 127 || (code >= 48 && code <= 57) || (code >= 97 && code <= 122));

/** What is shorter is in too many texts to be looked for by itself. */
const SHORTEST = 2;
export const isLongEnough = (word: string): boolean => codesOf(word).length >= SHORTEST;

/** The hashes of all three signs in a row in a folded text, and of the first two of each word and each run of others. */
export function gramsOfText(text: string): ReadonlyArray<number> {
  const codes = codesOf(text);
  const grams = new Set<number>();
  for (const [index, first] of codes.entries()) {
    const [second, third] = [codes[index + 1], codes[index + 2]];
    if (isSpace(first) || second === undefined || isSpace(second)) {
      continue;
    }
    if (!isOfWord(codes[index - 1]) || !isOfWord(first)) {
      grams.add(hashOf(first, second));
    }
    if (third !== undefined && !isSpace(third)) {
      grams.add(hashOf(first, second, third));
    }
  }
  return [...grams];
}

/** Those that a text with this word has. Of two letters it is one that begins a word. */
export function gramsOfWord(word: string): ReadonlyArray<number> {
  const codes = codesOf(SearchWords.fold(word));
  return codes.length <= SHORTEST
    ? [hashOf(...codes)]
    : codes.slice(2).map((third, index) => hashOf(codes[index] ?? 0, codes[index + 1] ?? 0, third));
}
