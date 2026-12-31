import { allHere, oneHere, openApp } from "./app.ts";

import { TokenId } from "@loft/domain/Auth";
import { RequestId } from "@loft/domain/Request";
import type { Ask } from "@loft/domain/Request";
import { ThreadId } from "@loft/domain/Thread";
import { PluginId } from "@loft/domain/Plugin";
import { beforeAll, expect, it } from "vite-plus/test";

import { answerAccesses, T3 } from "./accesses.ts";

// Who else has a hand in a turn, beside the level of the thread, and the way to where they are limited.

let app: Awaited<ReturnType<typeof openApp>>;
beforeAll(async () => {
  app = await openApp(
    [
      "by a program",
      "in the list",
      "from a chat",
      "taken off",
      "off in the list",
      "one of two",
      "by an agent",
      "by nobody known",
      "as far",
      "asked for another",
    ],
    answerAccesses,
  );
});

const OF_PROGRAM = {
  askedBy: [{ id: T3.id, name: T3.name, limitsAt: { page: "security", row: T3.id }, isLifted: false }],
  levels: ["colleague"],
} as const;
const ANNA = TokenId.make("person:anna");
const PICKER = "Model: Echo, permission level Colleague · Loft t3";
const LINE = "In this turn: Colleague · Loft t3";
const lines = () => allHere("p").filter(({ textContent }) => textContent.startsWith("In this turn:"));
const link = (name: string) => allHere("p a").find(({ textContent }) => textContent === name);
const markedRow = () => oneHere(`[data-setting="${T3.id}"]:has(.settings-mark)`);

it("leads from the name of a program to its access in the settings, and closes behind it", async () => {
  app.workFor("by a program", OF_PROGRAM);
  await app.open("by a program");
  await app.press(PICKER);
  await app.until("the line", () => lines().length === 1);
  expect(lines()[0]?.textContent).toBe(LINE);
  link(T3.name)?.click();
  await app.until("its row", () => markedRow() !== null);
  expect(markedRow()?.textContent).toContain(T3.name);
  await app.until("the picker to close", () => lines().length === 0);
});

it("does so from the list of levels too, where the keys reach it", async () => {
  app.workFor("in the list", OF_PROGRAM);
  await app.open("in the list");
  await app.press(PICKER);
  await app.press("Permissions: Colleague · Loft t3");
  await app.until("the line in the list", () => oneHere("[role=menu] p a") !== null);
  expect(oneHere("[role=menu] p a")?.getAttribute("role")).toBe("menuitem");
  oneHere("[role=menu] p a")?.click();
  await app.until("its row", () => markedRow() !== null);
  await app.until("the list and the picker to close", () => lines().length === 0);
});

it("leads to the bot of a chat, and nowhere where nobody knows who limits it", async () => {
  const bot = { page: PluginId.make("telegram"), row: "telegram:42" };
  app.workFor("from a chat", {
    askedBy: [
      { id: ANNA, name: "Anna (Telegram)", limitsAt: bot, isLifted: false },
      { id: TokenId.make("person:mira"), name: "Mira", limitsAt: null, isLifted: false },
    ],
    levels: ["read"],
  });
  await app.open("from a chat");
  await app.press("Model: Echo, permission level Read only · Anna (Telegram), Mira");
  await app.until("the line", () => lines().length === 1);
  expect(lines()[0]?.textContent).toBe("In this turn: Read only · Anna (Telegram), Mira");
  const { searchParams } = new URL(link("Anna (Telegram)")?.getAttribute("href") ?? "", window.location.href);
  expect([searchParams.get("settings"), searchParams.get("row")]).toEqual([bot.page, bot.row]);
  expect(link("Mira")).toBeUndefined();
});

const OFF = "Take the limit of Loft t3 off this turn";
const BACK = "Put the limit of Loft t3 back";

it("takes the limit off this turn beside the name, and puts it back there", async () => {
  app.workFor("taken off", OF_PROGRAM);
  await app.open("taken off");
  await app.press(PICKER);
  const [line] = lines();
  await app.press(OFF);
  await app.until("the limit to be off", () => line?.textContent === "No limit from Loft t3");
  expect(oneHere('[aria-label="Permissions: No limit from Loft t3"]')).not.toBeNull();
  await app.press(BACK);
  await app.until("the limit to be back", () => line?.textContent === LINE);
});

const lineInList = () => oneHere("[role=menu] p");
it("does so in the list of levels too, which stays open", async () => {
  app.workFor("off in the list", OF_PROGRAM);
  await app.open("off in the list");
  await app.press(PICKER);
  await app.press("Permissions: Colleague · Loft t3");
  await app.until("the line in the list", () => lineInList() !== null);
  expect(oneHere(`[role=menu] [aria-label="${OFF}"]`)?.getAttribute("role")).toBe("menuitem");
  oneHere(`[role=menu] [aria-label="${OFF}"]`)?.click();
  await app.until("the limit to be off", () => lineInList()?.textContent === "No limit from Loft t3");
  oneHere(`[role=menu] [aria-label="${BACK}"]`)?.click();
  await app.until("the limit to be back", () => lineInList()?.textContent === LINE);
});

it("leaves the limit of the other one", async () => {
  app.workFor("one of two", {
    askedBy: [{ id: ANNA, name: "Anna", limitsAt: null, isLifted: false }, ...OF_PROGRAM.askedBy],
    levels: ["colleague"],
  });
  await app.open("one of two");
  await app.press("Model: Echo, permission level Colleague · Anna, Loft t3");
  await app.press("Take the limit of Anna off this turn");
  await app.until("the other one alone", () => oneHere(`[aria-label="${PICKER}"]`) !== null);
  expect(oneHere('[aria-label="Put the limit of Anna back"]')).not.toBeNull();
  expect(oneHere(`[aria-label="${OFF}"]`)).not.toBeNull();
});

/** The level of the thread "in the list", whose agent wrote. */
const HOLDER = {
  id: TokenId.make("level:colleague:in the list"),
  threadId: ThreadId.make("in the list"),
  level: "colleague",
  isLifted: false,
} as const;
const OF_AGENT = "In this turn: Colleague · in the list";

it("names the thread whose agent limits the turn, leads there, and takes that off like any other limit", async () => {
  app.workFor("by an agent", { heldBy: [HOLDER] });
  await app.open("by an agent");
  await app.press("Model: Echo, permission level Colleague · in the list");
  await app.until("the line", () => lines().length === 1);
  const [line] = lines();
  expect(line?.textContent).toBe(OF_AGENT);
  await app.press("Take the limit of in the list off this turn");
  await app.until("the limit to be off", () => line?.textContent === "No limit from in the list");
  await app.press("Put the limit of in the list back");
  await app.until("the limit to be back", () => line?.textContent === OF_AGENT);
  link("in the list")?.click();
  await app.until("that thread", () => window.location.pathname === "/threads/in%20the%20list");
  await app.until("the picker to close", () => lines().length === 0);
});

it("says no name of a thread that is not there, and nothing of a level that limits nothing here", async () => {
  app.workFor("by nobody known", { heldBy: [{ ...HOLDER, threadId: null }] });
  await app.open("by nobody known");
  await app.press("Model: Echo, permission level Colleague · another thread");
  await app.until("the line", () => lines().length === 1);
  expect(lines()[0]?.querySelector("a")).toBeNull();
  app.workFor("as far", { heldBy: [{ ...HOLDER, level: "full" }] });
  await app.open("as far");
  await app.until("the plain level", () => oneHere('[aria-label="Model: Echo, permission level Standard"]') !== null);
});

const approvalFor = (because: ReadonlyArray<{ readonly threadId: ThreadId | null; readonly level: string }>): Ask => ({
  _tag: "Approval",
  action: { kind: "command.run", target: "nimbus", detail: "ls" },
  asked: { by: [{ kind: "basics", name: "Basics" }], lines: [], steps: [], because },
});
const said = () => allHere("form p").find(({ textContent }) => textContent.startsWith("Asked because"));
it("says on the card that only the level of another thread has it asked", async () => {
  app.workFor("asked for another", {});
  await app.open("asked for another");
  app.ask("asked for another", "one", approvalFor([{ threadId: HOLDER.threadId, level: "Standard" }]));
  await app.until("why it is asked", () => said() !== undefined);
  expect(said()?.textContent).toBe("Asked because in the list has Standard.");
  expect(said()?.querySelector("a")?.getAttribute("href")).toBe("/threads/in%20the%20list");
  app.settle({ requestId: RequestId.make("asked for another one"), answer: { _tag: "Declined" } });
  app.ask("asked for another", "two", approvalFor([{ threadId: ThreadId.make("gone"), level: "Standard" }]));
  await app.until("the other one", () => said()?.textContent === "Asked because another thread has Standard.");
});
