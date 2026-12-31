import { expect, it } from "vite-plus/test";

import { BrowserId } from "../src/Browser.ts";
import { BROWSER_TAB, OPENING_TAB, backTo, browserAt } from "../src/client/addresses.ts";

const id = BrowserId.make("one");
const page = (tab: number, isOpen: boolean, url = `https://example.com/${tab}`) => ({
  id,
  tab,
  title: `Page ${tab}`,
  url,
  isOpen,
});
const tabs = [page(1, true), page(2, false), page(3, false, "chrome://newtab/")];

it("shows a page again that went on, and loads the address of one that was closed", () => {
  expect(backTo({ id, tab: 1 }, { isOwn: true, tabs })).toEqual(browserAt({ id, tab: 1 }));
  const anew = backTo({ id, tab: 2 }, { isOwn: true, tabs });
  expect(anew).toMatchObject({ tab: OPENING_TAB.name, params: { browserId: id, url: "https://example.com/2" } });
  expect(backTo({ id }, { isOwn: true, tabs })?.tab).toBe(BROWSER_TAB.name);
});

it("has nothing for an empty page, for one that nobody knows, and for a closed one in a browser of another project", () => {
  expect(backTo({ id, tab: 3 }, { isOwn: true, tabs })).toBeUndefined();
  expect(backTo({ id, tab: 4 }, { isOwn: true, tabs })).toBeUndefined();
  expect(backTo({ id, tab: 2 }, { isOwn: false, tabs })).toBeUndefined();
  expect(backTo({ id, tab: 1 }, { isOwn: false, tabs })).toEqual(browserAt({ id, tab: 1 }));
});
