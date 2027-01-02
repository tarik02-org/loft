import { openApp } from "./app.ts";

import { flushSync } from "react-dom";
import { beforeAll, expect, it } from "vite-plus/test";

// The menu of the app in a browser, where it is a part of the one in the sidebar.

let app: Awaited<ReturnType<typeof openApp>>;
beforeAll(async () => {
  app = await openApp(["tides"]);
  await app.open("tides");
});

const trigger = () => document.querySelector<HTMLElement>("[data-app-sidebar] [aria-haspopup=menu]");
const items = () => [...document.querySelectorAll<HTMLElement>("[role=menu][data-open] [role^=menuitem]")];
const itemSaying = (label: string) =>
  items().find((one) => one.querySelector("[data-slot=menu-item-label]")?.textContent === label);
const press = (element: HTMLElement | null | undefined) => {
  flushSync(() => {
    element?.click();
  });
};
const openSubmenu = async (name: string, first: string) => {
  await app.until("the menu", () => itemSaying(name) !== undefined);
  press(itemSaying(name));
  await app.until(name, () => itemSaying(first) !== undefined);
};

it("has what the commands can do, and nothing that only the desktop app can", async () => {
  press(trigger());
  await openSubmenu("View", "Sidebar");

  expect(itemSaying("Sidebar")?.getAttribute("aria-checked")).toBe("true");
  expect(itemSaying("Reload")).toBeUndefined();
  expect(itemSaying("Quit Loft")).toBeUndefined();
  press(itemSaying("Sidebar"));
  await app.until("the sidebar to go", () => document.querySelector("[aria-label='Show the sidebar']") !== null);
});

it("opens by a key with the sidebar hidden, and does what is chosen where the person was", async () => {
  const field = document.querySelector<HTMLElement>("main [contenteditable=true]");
  field?.focus();
  app.key("F10");
  await openSubmenu("Thread", "Pin");
  expect(itemSaying("Stop the agent")?.hasAttribute("data-disabled")).toBe(true);
  press(itemSaying("Pin"));
  await app.until("the pin", () => app.server.asked("projects.update").length > 0);
  await app.until("the menu to go", () => items().length === 0);
  expect(document.activeElement).toBe(field);
});
