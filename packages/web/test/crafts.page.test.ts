import { PluginId } from "@loft/domain/Plugin";
import { CraftId } from "@loft/plugin-crafts/contract/CraftId";
import { SHOWN } from "@loft/plugin-crafts/Craft";
import type { Craft } from "@loft/plugin-crafts/Craft";
import { CraftRpcs } from "@loft/plugin-crafts/CraftRpcs";
import { beforeAll, expect, it, vi } from "vite-plus/test";

import { openApp } from "./app.ts";
import { agent, user } from "./conversations.ts";
import { coding } from "./runningPlugin.ts";

// A page that an agent has shown: its card, its tab, and its versions.

const file = { place: null, path: "/workspace/tides.html" };
const craft: Craft = {
  id: CraftId.make("tides"),
  file,
  title: "The tides",
  shownAt: 2,
  versions: [
    { number: 1, shownAt: 1 },
    { number: 2, shownAt: 2 },
  ],
};

let app: Awaited<ReturnType<typeof openApp>>;
beforeAll(async () => {
  app = await openApp(["harbor"], (server) => {
    server.answer("plugins.watch", () => [[{ ...coding, id: PluginId.make("crafts"), name: "Crafts" }]]);
    server.answerFor("crafts", CraftRpcs, {
      list: () => [craft],
      page: ({ version }) => `<p>Page ${version}</p>`,
    });
  });
  app.say("harbor", "idle", [
    user("Compare them"),
    SHOWN.make({ file, title: "The tides", version: 2 }),
    agent("There you are."),
  ]);
  await app.open("harbor");
});

const menu = async () => {
  [...document.querySelectorAll(".dv-tab")]
    .find((tab) => tab.textContent.includes("The tides"))
    ?.querySelector("[data-tab-menu]")
    ?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }));
  await app.until("the menu", () => document.querySelector("[role=menuitem]") !== null);
};
const pagesAsked = () => app.server.heard().filter(({ tag }) => tag === "crafts/page").length;

const status = () => [...document.querySelectorAll("[role=status]")].map(({ textContent }) => textContent);

it("has a card in the conversation, which opens its tab", async () => {
  await app.sees("tides.html · Version 2");
  await app.press("Open The tides");
  await app.until("its tab", () => app.tabs().some((words) => words.includes("The tides")));
  await app.until("where one is", () => status().some((words) => words.startsWith("Version")));
  expect(status()).toContain("Version 2 of 2");
});

it("goes back to a version, in a frame that has no way into Loft", async () => {
  await app.press("Previous version");
  await app.until("the first version", () => status().includes("Version 1 of 2"));
  await app.until("its page", () => document.querySelector("iframe") !== null);
  expect(document.querySelector("iframe")?.getAttribute("sandbox")).toBe("allow-scripts");
  expect(await app.button("Previous version")).toMatchObject({ disabled: true });
});

it("prints the page that is shown at once, without asking for it again", async () => {
  await app.until("the page asked for", () => pagesAsked() === 1);
  await menu();
  await app.press("Export as PDF…");
  // Not a moment later: a browser may have forgotten the press by then.
  expect(document.querySelector("iframe[data-printed-apart]")?.getAttribute("sandbox")).toBe(
    "allow-scripts allow-modals",
  );
  expect(pagesAsked()).toBe(1);
});

it("offers no print dialog where there is none, in an app on the home screen of an iPad", async () => {
  vi.stubGlobal("CSS", { ...CSS, supports: (name: string) => name === "-webkit-touch-callout" });
  const matchMedia = window.matchMedia.bind(window);
  vi.stubGlobal("matchMedia", (query: string) =>
    query === "(display-mode: standalone)" ? { matches: true } : matchMedia(query),
  );
  await menu();
  const entries = [...document.querySelectorAll("[role=menuitem]")].map(({ textContent }) => textContent);
  vi.unstubAllGlobals();
  expect(entries).toContain("Export as HTML");
  expect(entries).not.toContain("Export as PDF…");
});
