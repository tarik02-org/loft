import { isBlank } from "../Browser.ts";
import type { BrowserTab } from "../Browser.ts";

/** Where a page is from, without what is the same for most. */
export const hostOf = (url: string): string | undefined => URL.parse(url)?.host.replace(/^www\./, "");

/** What a tab is called: as its page calls itself, or by where that is from. */
export const titleOf = (tab: Pick<BrowserTab, "title" | "url">): string =>
  isBlank(tab) ? "New tab" : tab.title || hostOf(tab.url) || tab.url;
