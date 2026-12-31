import type { SettingsPart } from "@loft/domain/SettingsPart";
import * as SearchWords from "@loft/utils/SearchWords";
import { createContext, useContext, useMemo } from "react";
import type { ReactNode } from "react";

import { textOf } from "#/base/nodeText.ts";

// The search of the settings draws their pages as they are, and each part leaves out what was not found. What was has
// `data-found`: by that empty places around it are hidden, and what there is on a page is counted.

/** What the settings are searched for, as far down the page as this is. */
export interface Searched {
  /** Folded, each once. */
  readonly words: ReadonlyArray<string>;
  /** What the places around it are called. It counts together with what something says itself. */
  readonly around: string;
  /** Whether a place around it was found as such, so that all of it is shown. */
  readonly isWhole: boolean;
}
export const SearchedContext = createContext<Searched | undefined>(undefined);
export const useIsSearched = (): boolean => useContext(SearchedContext) !== undefined;

/** The page that a section is on, or the part of a page that has several. */
export interface PageAround {
  readonly words: string;
  /** Whether others stand beside it, so that it has to say what it is. */
  readonly isPart: boolean;
}
export const PageAroundContext = createContext<PageAround>({ words: "", isPart: false });

/** `found` by itself, or `shown` as a place around it was found. */
export type Finding = "found" | "shown" | "left out";

/** All words have to be there, and one of them in what it says itself: nobody wants a whole page for its name. */
export function findingOf({ words, around, isWhole }: Searched, text: string): Finding {
  return SearchWords.areIn(`${text}\n${around}`, words) && SearchWords.isAnyIn(text, words)
    ? "found"
    : isWhole
      ? "shown"
      : "left out";
}

interface Written extends Omit<SettingsPart, "id" | "description"> {
  readonly description?: ReactNode;
  /** What it holds, but shows elsewhere or not as text: a line of it is shown if it was found there. */
  readonly says?: ReadonlyArray<string> | undefined;
}

/** All that something is found by. */
export const writtenIn = ({ title, description, words = "", says = [] }: Written): string =>
  [title, textOf(description), words, ...says].join("\n");

interface SearchedSection extends Written {
  /** `null` for what the page itself is about, which is found by what else the page is called. */
  readonly id: string | null;
}

/** How a section was found; nothing while nobody searches. `inside` is for what is in it. */
export function useSearchedSection({ id, ...written }: SearchedSection) {
  const searched = useContext(SearchedContext);
  const page = useContext(PageAroundContext);
  const finding =
    searched === undefined ? undefined : findingOf(searched, `${writtenIn(written)}\n${id === null ? page.words : ""}`);
  const { title } = written;
  const inside = useMemo(
    () =>
      searched === undefined
        ? undefined
        : { ...searched, around: `${searched.around}\n${title}`, isWhole: finding !== "left out" },
    [searched, title, finding],
  );
  return { finding, inside };
}

/** How much of a text is shown before and after what was found in it. */
const [BEFORE, AFTER] = [32, 96];

/** The line that was found in what is not shown. */
export function Said({ says, shown }: { readonly says: ReadonlyArray<string>; readonly shown: string }) {
  const searched = useContext(SearchedContext);
  if (searched === undefined) {
    return null;
  }
  const hidden = searched.words.filter((word) => !SearchWords.areIn(shown, [word]));
  const [line] = says.flatMap((text) => {
    const [first] = SearchWords.placesInName(text, hidden);
    return first === undefined ? [] : [{ text, ...first }];
  });
  if (line === undefined) {
    return null;
  }
  const { text, start, end } = line;
  const [from, to] = [Math.max(0, start - BEFORE), end + AFTER];
  return (
    <p className="pt-0.5 text-xs leading-normal wrap-anywhere text-muted-foreground">
      {from > 0 && "…"}
      {text.slice(from, to)}
      {to < text.length && "…"}
    </p>
  );
}

/** For what holds sections or rows: hides those that have nothing which was found, but no news of a failure. */
export const ONLY_FOUND = "*:not-[[data-found],:has([data-found]),[role=alert],:has([role=alert])]:hidden";
