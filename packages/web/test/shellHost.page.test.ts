import { placeOnPage } from "./page.ts";
import { afterwards } from "./draw.ts";

import type { ShellBridge } from "@loft/domain/Shell";
import { expect, it } from "vite-plus/test";

import { makeShell } from "../src/host/shell.ts";

/** Whether the page holds the window as it is about to close. */
const holds = () => {
  const event = new Event("beforeunload", { bubbles: true, cancelable: true });
  placeOnPage().dispatchEvent(event);
  return event.defaultPrevented;
};
const inShell = (bridge: Omit<ShellBridge, "tell">, isBusy: () => boolean) => {
  afterwards(makeShell({ tell: () => undefined, ...bridge }).askBeforeLeaving(isBusy));
};

it("holds the window of the shell while something is on its way, where the shell asks", () => {
  let isBusy = false;
  inShell({ asksBeforeLeaving: true }, () => isBusy);
  expect(holds()).toBe(false);
  isBusy = true;
  expect(holds()).toBe(true);
});

it("never holds that of an older shell, which would not close and say nothing", () => {
  inShell({}, () => true);
  expect(holds()).toBe(false);
});
