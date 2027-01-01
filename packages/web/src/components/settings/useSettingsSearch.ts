import type { SettingsPageId } from "@loft/domain/SettingsPlace";
import { bestRowOn, useHits } from "@loft/ui/useHits";
import { useSettledDown } from "@loft/ui/useSettledDown";
import * as SearchWords from "@loft/utils/SearchWords";
import {
  useCallback,
  useDeferredValue,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import type { Page } from "#/components/settings/pages.ts";

interface SettingsSearchOptions {
  /** All that are looked through. */
  readonly pages: ReadonlyArray<Page>;
  /** The page that is shown without a search. */
  readonly shown: SettingsPageId;
  readonly onlyChanged: boolean;
  readonly onGo: (page: SettingsPageId, row: string | undefined) => void;
}

/** What somebody searches the settings for, and what has it. Without words again, the page is where it was. */
export function useSettingsSearch({ pages, shown, onlyChanged, onGo }: SettingsSearchOptions) {
  const scroller = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  // All pages are looked through, and one letter is in most of what they have: the field does not wait for that.
  const settled = useSettledDown(query);
  const asked = useDeferredValue(query === "" ? "" : settled);
  const words = useMemo(() => SearchWords.of(asked), [asked]);
  const isSearching = onlyChanged || words.length > 0;
  const { words: foundBy, hits } = useHits(scroller, words, isSearching);
  const isAnswered = query === asked && foundBy === words;
  const found = pages.flatMap((page) =>
    hits.filter(({ page: name }) => name === page.name).map(({ count, rank }) => ({ shown: page, count, rank })),
  );
  const [chosen, setChosen] = useState<SettingsPageId>();
  const [best] = found.toSorted((one, other) => other.rank - one.rank);
  const highlighted = (found.find(({ shown: page }) => page.name === chosen) ?? best)?.shown.name;

  /** Whether somebody pressed Enter, and what they typed is not looked for yet. */
  const isWaiting = useRef(false);
  /** Where the page was before somebody searched. */
  const before = useRef(0);
  const search = (next: string) => {
    if (query === "" && scroller.current !== null) {
      before.current = scroller.current.scrollTop;
    }
    setQuery(next);
    setChosen(undefined);
    isWaiting.current = false;
  };
  const leave = useCallback(() => {
    before.current = 0;
    setQuery("");
  }, []);
  const highlight = (name: SettingsPageId) => {
    setChosen(name);
    scroller.current?.querySelector(`[data-page="${CSS.escape(name)}"]`)?.scrollIntoView();
  };
  const open = (name: SettingsPageId) => {
    const wanted = scroller.current === null ? undefined : bestRowOn(scroller.current, name, words);
    leave();
    onGo(name, wanted);
  };
  const go = onlyChanged ? highlight : open;
  const goToBest = () => {
    // It may not have been looked for yet.
    isWaiting.current = !isAnswered;
    if (isAnswered && highlighted !== undefined) {
      go(highlighted);
    }
  };
  const answer = useEffectEvent(() => {
    if (isWaiting.current) {
      goToBest();
    }
  });
  useEffect(() => {
    if (isAnswered) {
      answer();
    }
  }, [isAnswered]);
  const last = useRef(shown);
  useLayoutEffect(() => {
    if (scroller.current !== null) {
      scroller.current.scrollTop = onlyChanged || words.length > 0 || last.current !== shown ? 0 : before.current;
    }
    last.current = shown;
  }, [words, shown, onlyChanged]);

  return {
    /** For what scrolls, with all pages in it while somebody searches. */
    scroller,
    query,
    words,
    isSearching,
    found,
    highlighted,
    /** The words that nothing has, once that is known. */
    missed: isSearching && foundBy === words && found.length === 0 ? asked.trim() : undefined,
    search,
    /** Is over with it, as somebody goes to a page. */
    leave,
    open,
    go,
    goToBest,
    highlight,
  };
}
