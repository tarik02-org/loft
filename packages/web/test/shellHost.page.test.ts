import { placeOnPage } from "./page.ts";
import { afterwards } from "./draw.ts";
import { bridge } from "./shell.ts";

import { expect, it } from "vite-plus/test";

import { browser } from "../src/host/browser.ts";
import { makeShell } from "../src/host/shell.ts";

/** Whether the page holds the window as it is about to close. */
const holds = () => {
  const event = new Event("beforeunload", { bubbles: true, cancelable: true });
  placeOnPage().dispatchEvent(event);
  return event.defaultPrevented;
};

it("holds the window of the shell while something is on its way", () => {
  let isBusy = false;
  afterwards(makeShell(bridge).askBeforeLeaving(() => isBusy));
  expect(holds()).toBe(false);
  isBusy = true;
  expect(holds()).toBe(true);
});

it("handles trackpad swipe history only in the desktop shell, respecting the system setting", () => {
  expect(browser.swipesHistory).toBe(false);
  expect(makeShell({ ...bridge, swipesHistory: true }).swipesHistory).toBe(true);
  expect(makeShell({ ...bridge, swipesHistory: false }).swipesHistory).toBe(false);
});
