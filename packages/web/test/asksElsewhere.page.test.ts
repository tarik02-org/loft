import { allHere, openApp } from "./app.ts";
import { agent, calls, user } from "./conversations.ts";
import { PHONE, sizePage, WIDE } from "./page.ts";
import { coding } from "./runningPlugin.ts";

import { PluginId } from "@loft/domain/Plugin";
import type { Ask } from "@loft/domain/Request";
import { SubscriptionId } from "@loft/domain/Subscription";
import { ThreadId } from "@loft/domain/Thread";
import { ChatRpcs } from "@loft/plugin-chat/ChatRpcs";
import type { ShownAsks } from "@loft/plugin-chat/ChatRpcs";
import { ConnectionId } from "@loft/plugin-chat/contract/Chat";
import { TelegramRpcs } from "@loft/plugin-telegram/TelegramRpcs";
import { beforeAll, expect, it } from "vite-plus/test";

// Where else than to itself what a thread asks goes: a sign at its message field, and a word on what waits.

const TELEGRAM = { connectionId: ConnectionId.make("telegram:7"), place: null };
const asks = new Map<string, ShownAsks>();

let app: Awaited<ReturnType<typeof openApp>>;
beforeAll(async () => {
  app = await openApp(["Plan the week", "Weather", "Dome", "Alone", "Pocket"], (loft) => {
    loft.answer("plugins.watch", () => [
      [
        { ...coding, id: PluginId.make("chat"), name: "Chats" },
        { ...coding, id: PluginId.make("telegram"), name: "Telegram" },
      ],
    ]);
    loft.answerFor("telegram", TelegramRpcs, { bots: () => [] });
    loft.answerFor("chat", ChatRpcs, { list: () => [], asks: ({ threadId }) => asks.get(threadId) ?? null });
    loft.answer("threads.waits", () => [
      {
        threadId: ThreadId.make("Pocket"),
        waits: [{ _tag: "Event", name: "issue.opened", since: Date.now(), subscriptionId: SubscriptionId.make("one") }],
      },
    ]);
  });
  for (const name of ["Weather", "Pocket"]) {
    app.say(name, "idle", [user("Look."), agent(`${name} is well.`)]);
  }
  for (const name of ["Dome", "Alone"]) {
    app.say(name, "running", [user("Book it."), calls("call", "ask", {})]);
  }
});

const SAYS = "Questions and approvals go to your chat with Loft in Telegram too";
/** In the page of the tab in front. */
const signs = () => app.buttonsSaying("Asks in Telegram");
const popup = () => document.querySelector("[data-slot=popover-popup]")?.textContent;
const night: Ask = {
  _tag: "Questions",
  questions: [{ name: "Night", question: "Which night?", choices: [], several: false }],
  isAwaited: true,
};
/** What the card in sight says. */
const card = () =>
  allHere("main form").find(
    (one) => one.checkVisibility({ visibilityProperty: true }) && one.textContent.includes("Which night?"),
  )?.textContent;

it("says at the message field where else it asks, in full once it is pressed, and leads to where the work is from", async () => {
  asks.set("Weather", { ...TELEGRAM, from: ThreadId.make("Plan the week") });
  await app.open("Weather");
  await app.until("the sign", () => signs().length === 1);
  await app.press(SAYS);
  await app.until("the whole sentence", () => popup() !== undefined);
  expect(popup()).toContain(`${SAYS}.`);
  await app.press("Open “Plan the week”");
  await app.comesTo("Plan the week");
});

it("says on what waits that it can be answered there too, and nothing where a thread asks only here", async () => {
  asks.set("Dome", { ...TELEGRAM, from: null });
  app.ask("Dome", "call", night);
  await app.open("Dome");
  await app.until("the word on the card", () => card()?.includes("Also in Telegram") === true);
  app.ask("Alone", "call", night);
  await app.open("Alone");
  await app.until("the card", () => card() !== undefined);
  expect(card()).not.toContain("Also in");
});

it("goes once the person has written there themselves", async () => {
  await app.open("Weather");
  await app.until("the sign", () => signs().length === 1);
  asks.delete("Weather");
  app.know("Weather", { updatedAt: Date.now() + 1000 });
  await app.until("no sign", () => signs().length === 0);
  expect(await app.button("Equipment: nothing added")).toBeDefined();
});

it("is in sight on a phone too, where the controls of a thread are in a sheet", async () => {
  sizePage(PHONE);
  asks.set("Pocket", { ...TELEGRAM, from: null });
  await app.open("Pocket");
  await app.until("the sign", () => signs().length === 1);
  const isBesideTheLine = signs()[0]?.closest("div:has([data-waits-line])") !== null;
  const controls = app.buttonsSaying("Equipment").length;
  sizePage(WIDE);
  expect(isBesideTheLine).toBe(true);
  expect(controls).toBe(0);
});
