import { agent, openApp, user } from "./app.ts";
import { bridge } from "./shell.ts";

import type { ShellBridge, ShellChosen, ShellMenu } from "@loft/domain/Shell";
import { flushSync } from "react-dom";
import { beforeEach, expect, it } from "vite-plus/test";

// The menus of fields in the desktop app, which tells the page what there is to do.

const chosen: Array<ShellChosen> = [];
let show: (menu: ShellMenu) => void = () => undefined;
const shell: ShellBridge = {
  ...bridge,
  tell: (message) => {
    if (message._tag === "Chosen") {
      chosen.push(message.chosen);
    }
  },
  heedMenus: (heed) => {
    show = heed;
    return () => undefined;
  },
};
Object.assign(window, { loftShell: shell });

const app = await openApp(["tides"], () => undefined);
app.say("tides", "idle", [user("When is it high?"), agent("At noon.")]);
await app.open("tides");

beforeEach(() => {
  chosen.length = 0;
});

const field = () => document.querySelector<HTMLElement>("[contenteditable=true]");
/** The right button, of which the page hears first, and then the shell. */
function ask(menu: Partial<ShellMenu>, shiftKey = false) {
  field()?.focus();
  const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, shiftKey });
  field()?.dispatchEvent(event);
  // Held back here, the shell would never hear of it.
  expect(event.defaultPrevented).toBe(false);
  flushSync(() => {
    show({ isField: true, can: ["paste", "pastePlain", "selectAll"], misspelled: "", suggestions: [], ...menu });
  });
}
const items = () => [...document.querySelectorAll<HTMLElement>("[role=menuitem]")];
/** Without their keys. */
const labels = () => items().map(({ textContent }) => textContent.replace(/Ctrl.*$/, ""));
const isGone = () => app.until("the end of the menu", () => items().length === 0);

it("has what is done to the text, and below it what the message can have", async () => {
  ask({ misspelled: "keeperr", suggestions: ["keeper", "keepers"] });
  await app.until("the menu", () => items().length > 0);
  expect(labels()).toEqual([
    "keeper",
    "keepers",
    "Add to dictionary",
    "Cut",
    "Copy",
    "Paste",
    "Paste as plain text",
    "Select all",
    "Files…",
    "Credential…",
    "Move to stash",
    "Stash…",
  ]);
  const off = items().filter((one) => one.getAttribute("aria-disabled") === "true");
  expect(off.map(({ textContent }) => textContent)).toEqual(["CutCtrl+X", "CopyCtrl+C", "Move to stash", "Stash…"]);
  await app.press("keeper");
  expect(chosen).toEqual([{ _tag: "Respell", word: "keeper" }]);
  await isGone();
});

it("leaves it to the system with Shift", () => {
  ask({}, true);
  expect(chosen).toEqual([{ _tag: "System" }]);
  expect(items()).toEqual([]);
});

it("has only Copy for what is selected and not written", async () => {
  ask({ isField: false, can: ["copy"] });
  await app.until("the menu", () => items().length > 0);
  expect(labels()).toEqual(["Copy"]);
  items()[0]?.click();
  expect(chosen).toEqual([{ _tag: "Edit", edit: "copy" }]);
  await isGone();
});
