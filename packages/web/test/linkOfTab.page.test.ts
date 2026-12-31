import { agent, allHere, openApp, user } from "./app.ts";
import { coding } from "./runningPlugin.ts";

import { offerOf } from "@loft/client/commands/offers";
import { CodingRpcs } from "@loft/plugin-coding/CodingRpcs";
import { AccountId } from "@loft/plugin-coding/contract/Forge";
import type { Commit, Pull } from "@loft/plugin-coding/contract/Forge";
import { flushSync } from "react-dom";
import { beforeAll, beforeEach, expect, it } from "vite-plus/test";

// The address of what a tab shows, which its menu copies, as does that of the pull request itself.

const accountId = AccountId.make("ann");
const PULL: Pull = {
  ref: { accountId, repository: "acme/app", kind: "pull", number: 12 },
  url: "https://forge.example/acme/app/pull/12",
  title: "Fix login",
  author: null,
  labels: [],
  createdAt: 0,
  updatedAt: 0,
  state: "open",
  head: "fix-login",
  base: "main",
  body: "",
  commit: "c0ffee1",
  commits: 1,
  files: 1,
  added: 1,
  removed: 1,
  reviewed: null,
  reviewers: [],
  assignees: [],
  merging: "possible",
  methods: [],
  checks: [],
  entries: [],
};
const COMMIT: Commit = {
  ref: { accountId, repository: "acme/app", commit: "c0ffee1" },
  id: "c0ffee1",
  url: "https://forge.example/acme/app/commit/c0ffee1",
  title: "Ask twice",
  body: "",
  author: null,
  at: 0,
  added: 1,
  removed: 1,
  files: [],
  isCut: false,
};

let copied: ReadonlyArray<string> = [];
let app: Awaited<ReturnType<typeof openApp>>;
beforeAll(async () => {
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: {
      writeText: (text: string) => {
        copied = [...copied, text];
        return Promise.resolve();
      },
    },
  });
  app = await openApp(["tides"], (server) => {
    server.answer("plugins.watch", () => [[coding]]);
    server.answerFor("coding", CodingRpcs, {
      hosts: () => [[]],
      accounts: () => ({ accounts: [], sites: [] }),
      links: () => [],
      speakers: () => [],
      opened: () => undefined,
      pull: () => PULL,
      files: () => [],
      commit: () => COMMIT,
    });
  });
  app.say("tides", "idle", [
    user("What is open?"),
    agent(
      "See [@the login](loft:coding/pull/ann/acme/app/12) and [@its commit](loft:coding/commit/ann/acme/app/c0ffee1).",
    ),
  ]);
  await app.open("tides");
});
beforeEach(() => {
  copied = [];
});

const tabOf = (title: string) => allHere("main [role=tab]").find(({ textContent }) => textContent.includes(title));
const entries = () => [...document.querySelectorAll("[role=menuitem]")].map(({ textContent }) => textContent);
const openMenu = async (title: string) => {
  flushSync(() => {
    tabOf(title)
      ?.querySelector("[data-tab-menu]")
      ?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 }));
  });
  await app.until("the menu", () => entries().length > 0);
};
const goTo = async (title: string) => {
  tabOf(title)?.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
  await app.until(`${title} in front`, () => tabOf(title)?.getAttribute("aria-selected") === "true");
};
const chip = (kind: string) => document.querySelector<HTMLElement>(`[data-loft-mention*="loft:coding/${kind}/"]`);
const openFrom = async (kind: string, title: string) => {
  await app.until(`the ${kind} in the text`, () => chip(kind) !== null);
  chip(kind)?.click();
  await app.until("its tab", () => tabOf(title) !== undefined);
};
const copyCommand = () => offerOf("tab.copyLink", false);

it("copies the address of a pull request, from the menu of its tab and from its own", async () => {
  await openFrom("pull", "Fix login");
  await openMenu("Fix login");
  const all = entries();
  expect(all.slice(all.indexOf("Mention in message"), all.indexOf("Mention in message") + 2)).toEqual([
    "Mention in message",
    "Copy link",
  ]);
  await app.press("Copy link");
  await app.until("it to be copied", () => copied.length === 1);
  await app.until("no menu", () => entries().length === 0);

  await goTo("Fix login");
  await app.press("More");
  await app.until("its own menu", () => entries().length > 0);
  const own = entries();
  expect(own[own.findIndex((text) => text.startsWith("Open on")) + 1]).toBe("Copy link");
  await app.press("Copy link");
  await app.until("it to be copied again", () => copied.length === 2);
  expect(copied).toEqual([PULL.url, PULL.url]);
});

it("copies that of the tab in front by a command, and has none for a thread", async () => {
  await goTo("tides");
  await openFrom("commit", "Ask twice");
  await app.until("the command", () => copyCommand() !== undefined);
  copyCommand()?.run();
  await app.until("it to be copied", () => copied.length === 1);
  expect(copied).toEqual([COMMIT.url]);
  await goTo("tides");
  await app.until("no such command", () => copyCommand() === undefined);
});
