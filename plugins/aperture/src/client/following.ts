import { isBlank } from "../Browser.ts";
import type { BrowserId, BrowserTab, TabRef } from "../Browser.ts";

/** A tab of Loft that shows a browser's. */
interface Shown extends TabRef {
  /** Whether the person is in it. */
  readonly isActive: boolean;
}

/** What becomes of Loft's tabs when those of browsers have changed. */
interface Steps {
  readonly close: ReadonlyArray<TabRef>;
  /** Shown behind the others. */
  readonly add: ReadonlyArray<TabRef>;
  readonly replace: ReadonlyArray<{ readonly tab: TabRef; readonly by: TabRef }>;
}

/** An agent may open dozens. From this many of one browser on, more of them are only counted beside the address. */
export const MOST_BY_THEMSELVES = 4;

export const keyOf = ({ id, tab }: TabRef): string => `${id}/${tab}`;

/** Those that are no news any more. Every tab begins empty, and is news only once it has a page. */
export const knownOf = (tabs: ReadonlyArray<BrowserTab>): ReadonlyArray<string> =>
  tabs.filter((tab) => !isBlank(tab)).map(keyOf);

/**
 * The browsers there are, with those of tabs here that were not there before either: somebody has just opened one, and it
 * is not known yet. Without `before`, which is as the page is loaded, there are none of these.
 */
export const withNew = (
  there: ReadonlySet<BrowserId>,
  shown: ReadonlyArray<TabRef>,
  before: ReadonlySet<BrowserId> | undefined,
): ReadonlySet<BrowserId> =>
  before === undefined ? there : new Set([...there, ...shown.flatMap(({ id }) => (before.has(id) ? [] : [id]))]);

interface Followed {
  readonly tabs: ReadonlyArray<BrowserTab>;
  readonly browsers: ReadonlySet<BrowserId>;
  /** Tabs that were there before, by `knownOf`: only others are news. */
  readonly known: ReadonlySet<string>;
  /** Browsers whose tabs were told before. What one has as it is attached is no news either. */
  readonly familiar: ReadonlySet<BrowserId>;
  readonly shown: ReadonlyArray<Shown>;
}

/**
 * Closes what is gone, and shows new tabs of browsers that are shown already. They come from agents, as those that the
 * person opens are shown at once by who opened them. A browser without a tab here is one that nobody asked to see.
 */
export function stepsFor({ tabs, browsers, known, familiar, shown }: Followed): Steps {
  const stateOf = new Map(tabs.map((tab) => [keyOf(tab), tab]));
  const close = shown.filter((tab) => !browsers.has(tab.id) || stateOf.get(keyOf(tab))?.isOpen === false);
  const add: Array<Steps["add"][number]> = [];
  const replace: Array<Steps["replace"][number]> = [];
  const left = shown.filter((tab) => !close.includes(tab));
  const isShown = new Set(shown.map(keyOf));
  for (const tab of tabs) {
    const its = left.filter(({ id }) => id === tab.id);
    const isNews =
      familiar.has(tab.id) && tab.isOpen && !isBlank(tab) && !known.has(keyOf(tab)) && !isShown.has(keyOf(tab));
    if (!isNews || its.length === 0) {
      continue;
    }
    // The page of a new browser is empty until the agent opens another tab, and nobody wants to watch that.
    const empty = its.find((one) => {
      const page = stateOf.get(keyOf(one));
      return !one.isActive && page !== undefined && isBlank(page);
    });
    if (empty !== undefined) {
      replace.push({ tab: empty, by: tab });
      left.splice(left.indexOf(empty), 1, { ...tab, isActive: false });
    } else if (its.length < MOST_BY_THEMSELVES) {
      add.push(tab);
      left.push({ ...tab, isActive: false });
    }
  }
  return { close, add, replace };
}
