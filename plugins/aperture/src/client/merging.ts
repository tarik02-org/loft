import type { BrowserId, BrowserTab, TabRef } from "../Browser.ts";
import { keyOf } from "./following.ts";

/** What a connection tells of a browser's tabs, before the server knows it. */
export interface Live {
  readonly id: BrowserId;
  readonly tabs: ReadonlyArray<Pick<BrowserTab, "tab" | "title" | "url">>;
  /** Those that somebody else looks at. */
  readonly shared: ReadonlyArray<number>;
}

/** All tabs that are known, by the server and by the connections there are. `gone` are those that one saw closing. */
export function merged(
  told: ReadonlyArray<BrowserTab>,
  live: Iterable<Live>,
  gone: ReadonlySet<string>,
): ReadonlyArray<BrowserTab> {
  const all = new Map(told.map((tab) => [keyOf(tab), gone.has(keyOf(tab)) ? { ...tab, isOpen: false } : tab]));
  for (const { id, tabs } of live) {
    for (const { tab, title, url } of tabs) {
      const ref: TabRef = { id, tab };
      const before = all.get(keyOf(ref));
      // One that is closed here goes on a moment there.
      all.set(keyOf(ref), { ...ref, title, url, isOpen: before?.isOpen ?? !gone.has(keyOf(ref)) });
    }
  }
  return [...all.values()];
}
