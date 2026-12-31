import { comparable } from "@loft/domain/quotes";

import { markdownText } from "../search/markdownText.ts";

/** What stands between quotation marks. An apostrophe within a word is none. */
const QUOTED =
  /"(?<a>[^"]+)"|“(?<b>[^“”]+)”|„(?<c>[^„“”]+)[“”]|«(?<d>[^«»]+)»|‘(?<e>(?:[^‘’]|’(?=\p{L}))+)’|(?<![\p{L}\p{N}])'(?<f>(?:[^']|'(?=\p{L}))+)'/gu;
/** Who said it, before the words: `User: use the second one`. */
const LABELLED = /^[^\n:]{1,40}:\s*(?<words>\S.*)$/s;
/** How much there may be besides a quote that is all of a reason. */
const LONGEST_LABEL = 40;

const wordsIn = (text: string) => text.match(/[\p{L}\p{N}]+/gu)?.length ?? 0;
/** Without what a sentence begins and ends with, which who quotes adds or leaves out. */
const bare = (text: string) => text.replace(/^[\s.…]+|[\s.,;:!?…]+$/gu, "");

/**
 * What of a reason may be somebody's words, the likeliest first: all of it, or what is in quotation marks. A single
 * word counts only as a quote that is all of the reason: `“pnpm”` in an explanation is a name and says nothing of who
 * wanted what.
 */
export function quotesIn(reason: string): ReadonlyArray<string> {
  const inside = [...reason.matchAll(QUOTED)]
    .map(({ 0: all, groups = {} }) => ({ all, words: Object.values<string | undefined>(groups).find(Boolean) ?? "" }))
    .filter(({ all, words }) => wordsIn(words) > 1 || reason.trim().length - all.length <= LONGEST_LABEL)
    .map(({ words }) => words)
    .toSorted((one, other) => other.length - one.length);
  const labelled = LABELLED.exec(reason.trim())?.groups?.["words"] ?? "";
  const wanted = [...[reason, labelled].filter((one) => wordsIn(one) > 1), ...inside];
  const written = wanted.flatMap((one) => [one, bare(one), markdownText(one, { lineBreaks: true })]);
  return [...new Map(written.map((one) => [comparable(one).text.trim(), one])).values()].filter(
    (one) => wordsIn(one) > 0,
  );
}
