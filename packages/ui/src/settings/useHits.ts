import { makeMarks, namesIn } from "#/text/findRanges.ts";
import * as SearchWords from "@loft/utils/SearchWords";
import * as Equal from "effect/Equal";
import { useLayoutEffect, useState } from "react";
import type { RefObject } from "react";

/** What was found on a page. */
export interface Hits {
  readonly page: string;
  readonly count: number;
  /** How well the best name of what was found fits the words. */
  readonly rank: number;
}

interface FoundFor {
  /** The words that it was found by, as they were given. */
  readonly words: ReadonlyArray<string>;
  readonly hits: ReadonlyArray<Hits>;
}
const NONE: FoundFor = { words: [], hits: [] };

/** The more, the better its name is what is looked for: 0 where only something else is. */
const rankOf = (title: string, phrase: string): number =>
  SearchWords.areIn(title, SearchWords.of(phrase)) ? 4 - SearchWords.rankOf(title, phrase) : 0;

const titleOf = (element: Element): string => element.querySelector("h2, h3")?.textContent ?? "";

const foundOn = (page: Element) => [...page.querySelectorAll<HTMLElement>("[data-found]")];

function hitsOn(page: HTMLElement, phrase: string): ReadonlyArray<Hits> {
  const all = foundOn(page);
  // Those that lead to a part by its name are shown only while there is nothing else of it.
  const own = all.filter((element) => element.closest("[data-by-name]") === null);
  const parts = new Set(own.map((element) => element.closest("[data-part-body]")));
  const byName = all.filter((element) => {
    const body = element.closest("[data-by-name]")?.previousElementSibling;
    return body !== undefined && body !== null && !parts.has(body);
  });
  const shown = [...own, ...byName];
  // One goes to the page that is called so before a section with the same name.
  const ofPage = rankOf(titleOf(page), phrase);
  return shown.length === 0
    ? []
    : [
        {
          page: page.dataset["page"] ?? "",
          count: shown.reduce((sum, { dataset }) => sum + (dataset["found"] === "" ? 1 : Number(dataset["found"])), 0),
          rank: Math.max(ofPage === 0 ? 0 : ofPage + 0.5, ...shown.map((element) => rankOf(titleOf(element), phrase))),
        },
      ];
}

/**
 * What a search has found on each page below `root`, and marks the words there. It is read off the page: what parts
 * leave out is known only to them, and some of it comes later from the server.
 */
export function useHits(
  root: RefObject<HTMLElement | null>,
  words: ReadonlyArray<string>,
  isSearching: boolean,
): FoundFor {
  const [found, setFound] = useState(NONE);
  useLayoutEffect(() => {
    const { current: element } = root;
    if (element === null || !isSearching) {
      return undefined;
    }
    const marks = makeMarks();
    const read = () => {
      const phrase = words.join(" ");
      const next = [...element.querySelectorAll<HTMLElement>("[data-page]")].flatMap((page) => hitsOn(page, phrase));
      setFound((before) =>
        before.words === words && Equal.equals(before.hits, next) ? before : { words, hits: next },
      );
      if (words.length > 0) {
        marks.draw(namesIn(element, words));
      }
    };
    read();
    const observer = new MutationObserver(read);
    observer.observe(element, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["data-found"],
    });
    return () => {
      observer.disconnect();
      marks.clear();
    };
  }, [root, words, isSearching]);
  return found.words === words ? found : NONE;
}

/** The row of what fits the words best on a page, for a link to it. */
export const bestRowOn = (root: Element, page: string, words: ReadonlyArray<string>): string | undefined => {
  const phrase = words.join(" ");
  const [group] = root.querySelectorAll(`[data-page="${CSS.escape(page)}"]`);
  const [best] = (group === undefined ? [] : foundOn(group))
    .filter((element) => element.checkVisibility())
    .toSorted((one, other) => rankOf(titleOf(other), phrase) - rankOf(titleOf(one), phrase));
  return best?.closest<HTMLElement>("[data-setting]")?.dataset["setting"];
};
