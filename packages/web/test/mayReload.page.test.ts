import { afterwards, typeInto } from "./draw.ts";

import { forgetValues, holdValue } from "@loft/client/message/messageSecrets";
import { unsavedHere } from "@loft/client/unsaved/unsaved";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import { mayReload, noteStarted } from "../src/connection/mayReload.ts";
import { watchActing } from "../src/host/acting.ts";

// Whether a page may go after an update without taking anything with it that somebody has begun.

watchActing();
const touch = () => window.dispatchEvent(new Event("pointerdown"));
let sight: DocumentVisibilityState = "visible";
const show = (now: DocumentVisibilityState) => {
  sight = now;
  document.dispatchEvent(new Event("visibilitychange"));
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => sight);
  sight = "visible";
  touch();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});
const later = (seconds: number) => vi.setSystemTime(Date.now() + seconds * 1000);

/** Something on the page, until the test is over. */
const put = <Name extends keyof HTMLElementTagNameMap>(
  name: Name,
  attributes: Readonly<Record<string, string>> = {},
) => {
  const element = document.createElement(name);
  for (const [key, value] of Object.entries(attributes)) {
    element.setAttribute(key, value);
  }
  element.append("Something");
  document.body.append(element);
  afterwards(() => {
    element.remove();
  });
  return element;
};

it("leaves a page alone that somebody uses, until nobody has touched it for a little while", () => {
  expect(mayReload()).toBe(false);
  later(30);
  expect(mayReload()).toBe(false);
  touch();
  later(50);
  expect(mayReload()).toBe(false);
  later(20);
  expect(mayReload()).toBe(true);
});

it("goes at once behind another tab, and on a phone that wakes up after a while", () => {
  show("hidden");
  expect(mayReload()).toBe(true);
  later(3600);
  show("visible");
  expect(mayReload()).toBe(true);
  touch();
  expect(mayReload()).toBe(false);
});

it("takes no open dialog and no menu along, but the settings, which the address brings back", () => {
  show("hidden");
  const settings = put("div", { role: "dialog", "data-by-address": "" });
  expect(mayReload()).toBe(true);
  settings.append(put("div", { role: "alertdialog" }));
  expect(mayReload()).toBe(false);
  settings.replaceChildren();
  const menu = put("div", { role: "menu" });
  expect(mayReload()).toBe(false);
  menu.remove();
  put("div", { role: "region" }).append(put("div", { role: "dialog" }));
  expect(mayReload()).toBe(true);
});

it("takes nothing along that is typed and kept nowhere", () => {
  show("hidden");
  const field = put("input", { type: "search" });
  field.focus();
  expect(mayReload()).toBe(true);
  typeInto(field, "tides");
  expect(mayReload()).toBe(false);
  field.blur();
  expect(mayReload()).toBe(true);
  const password = put("input", { type: "password" });
  typeInto(password, "tides at dawn");
  expect(mayReload()).toBe(false);
  password.remove();
  const letGo = unsavedHere.hold({
    name: "Name",
    isUnsaved: () => true,
    canBeSaved: () => true,
    save: () => Promise.resolve(true),
    discard: () => undefined,
  });
  expect(mayReload()).toBe(false);
  letGo();
  holdValue("one", { _tag: "Secret", value: "tide-token" });
  expect(mayReload()).toBe(false);
  forgetValues([{ key: "one" }]);
  expect(mayReload()).toBe(true);
});

it("waits only a moment where the update was started, and not while somebody writes there", () => {
  noteStarted();
  expect(mayReload()).toBe(false);
  later(4);
  expect(mayReload()).toBe(true);
  touch();
  expect(mayReload()).toBe(false);
  // It did not come: the page is as any other again.
  later(3600);
  touch();
  later(4);
  expect(mayReload()).toBe(false);
});
