// How texts and words are compared in a search, by the server and in the app: without case, in any language.

import { escape } from "effect/RegExp";

import * as Excerpt from "./Excerpt.ts";
import * as Latin from "./Latin.ts";

/**
 * As texts are compared. The length stays, so what is found in it is at the same place in the text, once that is in
 * its composed form (NFC). An apostrophe within a Ukrainian word is typed in several ways.
 */
const folded = (composed: string): string =>
  composed.replaceAll("İ", "i").toLowerCase().replace(/ς/g, "σ").replace(/[‘’ʼ]/g, "'").replace(/[“”]/g, '"');

export const fold = (text: string): string => folded(text.normalize("NFC"));

/** What is looked for, each word once. All signs in it are plain text. */
export const of = (query: string): ReadonlyArray<string> => [...new Set(fold(query).split(/\s+/).filter(Boolean))];

/**
 * A folded word, and the same as English has it for one or for several where neither is a part of the other: `proxy` and
 * `proxies`. All else that is several has the word itself in it.
 */
const formsOf = (word: string): ReadonlyArray<string> => {
  const [, one] = /^(.*[a-z][b-df-hj-np-tv-z])ies$/.exec(word) ?? [];
  const [, several] = /^(.*[a-z][b-df-hj-np-tv-z])y$/.exec(word) ?? [];
  return [word, ...(one === undefined ? [] : [`${one}y`]), ...(several === undefined ? [] : [`${several}ies`])];
};

/** Whether a name has a word: as both are written, for one or for several, or as both are in Latin letters. */
const hasWord = (text: string, isPlain: boolean) => {
  const own = fold(text);
  let latin: string | undefined;
  return (word: string): boolean => {
    if (formsOf(word).some((form) => own.includes(form))) {
      return true;
    }
    if (isPlain && Latin.isPlain(word)) {
      return false;
    }
    const wanted = Latin.of(word);
    return wanted !== "" && (latin ??= Latin.of(text)).includes(wanted);
  };
};

/** Whether all of them are somewhere in a name, or in a few words about something: "сільпо" is in "silpo", and the other way. */
export const areIn = (text: string, words: ReadonlyArray<string>): boolean =>
  words.every(hasWord(text, Latin.isPlain(text)));

/** Whether at least one is. */
export const isAnyIn = (text: string, words: ReadonlyArray<string>): boolean =>
  words.some(hasWord(text, Latin.isPlain(text)));

const BETWEEN = /[\s@._/:-]+/;
const partsOf = (text: string): ReadonlyArray<string> => text.split(BETWEEN).filter((part) => part !== "");

/** Whether each word that is typed begins a part of a name: "an kr" finds `anna.kravets` and "Анна Кравець". */
export const areBegunIn = (names: ReadonlyArray<string>, query: string): boolean => {
  const parts = names.map((name) => [partsOf(fold(name)), partsOf(Latin.of(name))] as const);
  return partsOf(fold(query)).every((word) => {
    const latin = Latin.of(word);
    return parts.some(
      ([own, inLatin]) =>
        own.some((part) => part.startsWith(word)) || (latin !== "" && inLatin.some((part) => part.startsWith(latin))),
    );
  });
};

/** `rankOf` for a name and what was typed in the same letters. */
function fitOf(name: string, typed: string): number {
  if (typed === "") {
    return 3;
  }
  if (name.startsWith(typed)) {
    return name === typed ? 0 : 1;
  }
  return [...partsOf(name), ...name.split(" ")].some((part) => part.startsWith(typed)) ? 2 : 3;
}

/**
 * How well a name is what was typed, for the order of a list, the best first: 0 for one that is just that, 1 for one that
 * begins with it, 2 for one with a word that does, and 3 for all others.
 */
export function rankOf(name: string, query: string): number {
  const own = fitOf(phrase(name), phrase(query));
  return own === 0 || (Latin.isPlain(name) && Latin.isPlain(query))
    ? own
    : Math.min(own, fitOf(Excerpt.line(Latin.of(name)), Excerpt.line(Latin.of(query))));
}

/** The best of them first. Those that are as good stay in their order. */
export const byRank = <One>(all: ReadonlyArray<One>, query: string, nameOf: (one: One) => string): ReadonlyArray<One> =>
  all
    .map((one) => ({ one, rank: rankOf(nameOf(one), query) }))
    .toSorted((one, other) => one.rank - other.rank)
    .map(({ one }) => one);

/** The one of a phrase that is rarest in a text, most of the time. */
export const longestWord = (phrase: string): string =>
  (phrase.match(/[\p{L}\p{N}]+/gu) ?? []).toSorted((one, other) => other.length - one.length)[0] ?? "";

export interface TextRange {
  readonly start: number;
  readonly end: number;
}

/** A letter with the marks that belong to it. */
const LETTERS = /\P{M}\p{M}*|\p{M}+/gu;

/** For each place in the composed form of a text, where that is in the text itself. */
function placesIn(text: string): ReadonlyArray<number> {
  const places: number[] = [];
  for (const { 0: letter, index } of text.matchAll(LETTERS)) {
    places.push(...Array.from({ length: letter.normalize("NFC").length }, () => index));
  }
  return [...places, text.length];
}

/** What is looked for as it stands, however much space is between its words. */
export const phrase = (query: string): string => Excerpt.line(fold(query));

/** Calls with each place where a folded word or phrase is in a folded text. A phrase does not go over the end of a line. */
function eachIn(text: string, wanted: string, use: (start: number, end: number) => void): void {
  if (wanted === "") {
    return;
  }
  if (wanted.includes(" ")) {
    const words = wanted.split(" ").map(escape);
    for (const { 0: found, index } of text.matchAll(new RegExp(words.join(String.raw`[^\S\n]+`), "g"))) {
      use(index, index + found.length);
    }
    return;
  }
  for (let at = text.indexOf(wanted); at !== -1; at = text.indexOf(wanted, at + wanted.length)) {
    use(at, at + wanted.length);
  }
}

/** How often a folded word or phrase is in a folded text. */
export function countIn(text: string, wanted: string): number {
  let count = 0;
  eachIn(text, wanted, () => {
    count += 1;
  });
  return count;
}

/** Where folded words or phrases are in a text, from its beginning to its end. */
export function occurrencesIn(text: string, phrases: ReadonlyArray<string>): ReadonlyArray<TextRange> {
  const composed = text.normalize("NFC");
  const places = composed === text ? undefined : placesIn(text);
  const within = folded(composed);
  const found: TextRange[] = [];
  for (const wanted of phrases) {
    eachIn(within, wanted, (start, end) => {
      found.push({ start: places?.[start] ?? start, end: places?.[end] ?? end });
    });
  }
  return found.toSorted((one, other) => one.start - other.start || other.end - one.end);
}

/** Where words are in a name, as `areIn` finds them: what a list marks. */
export function placesInName(name: string, words: ReadonlyArray<string>): ReadonlyArray<TextRange> {
  const own = words.map((word) => occurrencesIn(name, formsOf(word)));
  if (own.every((found) => found.length > 0)) {
    return apart(own.flat().toSorted((one, other) => one.start - other.start || other.end - one.end));
  }
  const { text, places } = Latin.written(name);
  const found = words.flatMap((word, nth) => {
    const asWritten = own[nth] ?? [];
    const ranges: TextRange[] = [...asWritten];
    if (asWritten.length === 0) {
      eachIn(text, Latin.of(word), (start, end) => {
        // All of a letter that is several in Latin.
        const last = places[end - 1] ?? 0;
        ranges.push({
          start: places[start] ?? 0,
          end: places.find((place, at) => at >= end && place > last) ?? name.length,
        });
      });
    }
    return ranges;
  });
  return apart(found.toSorted((one, other) => one.start - other.start || other.end - one.end));
}

/** The same without those within or over another one, as they are drawn. */
export function apart(ranges: ReadonlyArray<TextRange>): ReadonlyArray<TextRange> {
  const joined: TextRange[] = [];
  for (const range of ranges) {
    const last = joined.at(-1);
    if (last === undefined || range.start >= last.end) {
      joined.push(range);
    } else if (range.end > last.end) {
      joined[joined.length - 1] = { start: last.start, end: range.end };
    }
  }
  return joined;
}
