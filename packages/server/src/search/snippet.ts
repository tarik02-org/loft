import { withoutHidden } from "@loft/domain/hiddenText";
import type { Snippet } from "@loft/domain/Search";
import { wordsSaid } from "@loft/domain/wordsSaid";
import * as Excerpt from "@loft/utils/Excerpt";
import * as SearchWords from "@loft/utils/SearchWords";

/** How much is shown before the first word that was found, and after it. */
const BEFORE = 50;
const AFTER = 190;

/** What an agent said as a person reads it, unless they look for something in a tag of it. */
export function shownOf(text: string, words: ReadonlyArray<string>): string {
  const said = wordsSaid(text);
  const folded = SearchWords.fold(said);
  return words.every((word) => folded.includes(word)) ? said : text;
}

/** The part of a text around the first of the folded words, on one line. */
export function snippetOf(text: string, words: ReadonlyArray<string>): Snippet {
  const at = SearchWords.occurrencesIn(text, words)[0]?.start ?? 0;
  const [from, to] = [Math.max(0, at - BEFORE), at + AFTER];
  const cut = Excerpt.line(withoutHidden(Excerpt.clip(Excerpt.clipEnd(text, text.length - from), to - from)));
  // Marks of formatting say nothing here, unless somebody looks for them.
  const around = words.some((word) => /[*`]/.test(word)) ? cut : cut.replace(/\*\*|`/g, "");
  const line = `${from > 0 ? "…" : ""}${around}${to < text.length ? "…" : ""}`;
  return { text: line, marks: SearchWords.apart(SearchWords.occurrencesIn(line, words)) };
}
