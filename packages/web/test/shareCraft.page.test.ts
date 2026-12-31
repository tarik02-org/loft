import { PluginId } from "@loft/domain/Plugin";
import { CraftId } from "@loft/plugin-crafts/contract/CraftId";
import { CraftRpcs } from "@loft/plugin-crafts/CraftRpcs";
import { SHOWN } from "@loft/plugin-crafts/Craft";
import { PortalId } from "@loft/plugin-portal/Portal";
import type { OpenPortal } from "@loft/plugin-portal/Portal";
import { PortalRpcs } from "@loft/plugin-portal/PortalRpcs";
import { expect, it } from "vite-plus/test";

import { openApp } from "./app.ts";
import { user } from "./conversations.ts";
import { PHONE, sizePage } from "./page.ts";
import { coding } from "./runningPlugin.ts";

// A craft that somebody shares: Crafts and Portal together, which know each other by an opening alone.

const file = { place: null, path: "/workspace/tides.html" };
const wanted: Array<OpenPortal> = [];
let domain: string | null = null;
const app = await openApp(["harbor"], (server) => {
  server.answer("plugins.watch", () => [
    [
      { ...coding, id: PluginId.make("crafts"), name: "Crafts" },
      { ...coding, id: PluginId.make("portal"), name: "Portal" },
    ],
  ]);
  server.answerFor("crafts", CraftRpcs, {
    list: () => [
      { id: CraftId.make("tides"), file, title: "The tides", shownAt: 1, versions: [{ number: 1, shownAt: 1 }] },
    ],
  });
  server.answerFor("portal", PortalRpcs, {
    domain: () => domain,
    setDomain: (said) => {
      ({ domain } = said);
    },
    portals: () => [],
    openPortal: ({ newId: _newId, ...portal }) => {
      wanted.push(portal);
      const { lasts: _lasts, ...rest } = portal;
      return { ...rest, id: PortalId.make("one"), label: "tides-kxwpt", url: "https://tides.example/", until: null };
    },
  });
});

const entries = async () => {
  [...document.querySelectorAll(".dv-tab")]
    .find((tab) => tab.textContent.includes("The tides"))
    ?.querySelector("[data-tab-menu]")
    ?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }));
  await app.until("the menu", () => document.querySelector("[role=menuitem]") !== null);
  return [...document.querySelectorAll("[role=menuitem]")].map(({ textContent }) => textContent);
};
const dialog = () => document.querySelector("[role=dialog]");
/** That of the tab. A message in the conversation behind it has one of its own. */
const moreOfTab = () => document.querySelector<HTMLElement>("header button[aria-label=More]");

it("cannot be shared without a domain, and the menu says nothing of it", async () => {
  app.say("harbor", "idle", [user("Compare them"), SHOWN.make({ file, title: "The tides", version: 1 })]);
  await app.open("harbor");
  await app.press("Open The tides");
  await app.until("its tab", () => app.tabs().some((words) => words.includes("The tides")));
  expect(await entries()).not.toContain("Share…");
  app.key("Escape");
});

it("is shared by its name, for whoever has the link unless somebody says otherwise", async () => {
  window.history.pushState(null, "", "/threads/harbor?settings=portal");
  await app.until("the domain", () => document.querySelector("input[aria-label=Domain]") !== null);
  await app.fill("Domain", "pages.example.com");
  app.key("Enter", { on: document.querySelector("input[aria-label=Domain]") });
  await app.until("the list", () => dialog()?.textContent.includes("No open portals.") === true);
  window.history.pushState(null, "", "/threads/harbor");
  await app.until("the settings to close", () => dialog() === null);

  expect(await entries()).toContain("Share…");
  await app.press("Share…");
  await app.until("the form", () => dialog()?.textContent.includes("Share The tides") === true);
  expect(dialog()?.textContent).not.toContain("Environment");
  await app.press("Share");
  await app.until("what was wanted", () => wanted.length === 1);
  expect(wanted[0]).toMatchObject({
    target: { _tag: "Craft", craftId: "tides" },
    name: "The tides",
    audience: "link",
    lasts: "day",
  });
  await app.until("the way to the link", () => document.body.textContent.includes("Copy link"));
});

it("can be shared on a phone, where a tab has no menu but what is over it", async () => {
  sizePage(PHONE);
  await app.until("what is over the tab", () => moreOfTab() !== null);
  moreOfTab()?.click();
  await app.until("the way to share it", () => dialog()?.textContent.includes("Share…") === true);
  expect(dialog()?.textContent).toContain("Export as HTML");
});
