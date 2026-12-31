import { expect, it } from "vite-plus/test";

import { BrowserId, NEW_TAB } from "../src/Browser.ts";
import type { BrowserTab } from "../src/Browser.ts";
import { MOST_BY_THEMSELVES, keyOf, knownOf, stepsFor, withNew } from "../src/client/following.ts";
import { merged } from "../src/client/merging.ts";

const id = BrowserId.make("one");
const page = (tab: number, more: Partial<BrowserTab> = {}): BrowserTab => ({
  id,
  tab,
  title: `Page ${tab}`,
  url: `https://example.com/${tab}`,
  isOpen: true,
  ...more,
});
const shown = (tab: number, isActive = false) => ({ id, tab, isActive });
const follow = (
  tabs: ReadonlyArray<BrowserTab>,
  its: ReadonlyArray<ReturnType<typeof shown>>,
  before: ReadonlyArray<BrowserTab> = [],
  familiar = [id],
) => {
  const { close, add, replace } = stepsFor({
    tabs,
    browsers: new Set([id]),
    known: new Set(knownOf(before)),
    familiar: new Set(familiar),
    shown: its,
  });
  return {
    close: close.map(({ tab }) => tab),
    add: add.map(({ tab }) => tab),
    replace: replace.map(({ tab, by }) => [tab.tab, by.tab]),
  };
};
const NOTHING = { close: [], add: [], replace: [] };

it("closes a tab whose page was closed, or whose browser is gone", () => {
  expect(follow([page(1), page(2, { isOpen: false })], [shown(1), shown(2)], [page(1)])).toEqual({
    ...NOTHING,
    close: [2],
  });
  const gone = stepsFor({ tabs: [], browsers: new Set(), known: new Set(), familiar: new Set(), shown: [shown(1)] });
  expect(gone.close).toHaveLength(1);
  // Of one that is not known yet nobody has said that it is gone.
  expect(follow([], [shown(1)])).toEqual(NOTHING);
});

it("takes a browser for gone only if it was there, and as the page is loaded", () => {
  const nobody = new Set<BrowserId>();
  // Just opened, and not known yet.
  expect(withNew(nobody, [shown(1)], nobody).has(id)).toBe(true);
  expect(withNew(nobody, [shown(1)], new Set([id])).has(id)).toBe(false);
  expect(withNew(nobody, [shown(1)], undefined).has(id)).toBe(false);
  expect(withNew(new Set([id]), [], new Set([id])).has(id)).toBe(true);
});

it("puts an agent's new tab behind those of its browser", () => {
  expect(follow([page(1), page(2)], [shown(1)], [page(1)])).toEqual({ ...NOTHING, add: [2] });
  // Not what was there before, and not of a browser that nobody has here.
  expect(follow([page(1), page(2)], [shown(1)], [page(1), page(2)])).toEqual(NOTHING);
  expect(follow([page(1), page(2)], [], [page(1)])).toEqual(NOTHING);
});

it("leaves alone what a session has already as it is attached", () => {
  expect(follow([page(1), page(2)], [shown(1)], [], [])).toEqual(NOTHING);
});

it("does not flood the strip", () => {
  const tabs = Array.from({ length: 12 }, (_, index) => page(index + 1));
  const { add } = follow(tabs, [shown(1)], [page(1)]);
  expect(add).toHaveLength(MOST_BY_THEMSELVES - 1);
});

it("gives the place of an empty tab to the first page that an agent opens, unless the person is in it", () => {
  const empty = page(1, { url: NEW_TAB });
  expect(follow([empty, page(2)], [shown(1)], [empty])).toEqual({ ...NOTHING, replace: [[1, 2]] });
  expect(follow([empty, page(2)], [shown(1, true)], [empty])).toEqual({ ...NOTHING, add: [2] });
});

it("waits with a new tab until it has a page", () => {
  const before = [page(1), page(2, { url: "about:blank" })];
  expect(follow(before, [shown(1)], [page(1)])).toEqual(NOTHING);
  expect(follow([page(1), page(2)], [shown(1)], before)).toEqual({ ...NOTHING, add: [2] });
});

it("believes a connection before the server, but not that a tab goes on which was closed here", () => {
  const told = [page(1), page(2, { isOpen: false })];
  const live = [{ id, tabs: [page(1, { title: "Newer" }), page(2), page(3)], shared: [] }];
  const all = merged(told, live, new Set());
  expect(all.map(({ tab, title, isOpen }) => [tab, title, isOpen])).toEqual([
    [1, "Newer", true],
    [2, "Page 2", false],
    [3, "Page 3", true],
  ]);
  expect(merged(told, [], new Set([keyOf(page(1))])).map(({ isOpen }) => isOpen)).toEqual([false, false]);
});
