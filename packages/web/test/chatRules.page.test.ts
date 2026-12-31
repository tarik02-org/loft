import { typeInto } from "./draw.ts";
import { allHere, oneHere, openApp } from "./app.ts";
import { coding } from "./runningPlugin.ts";

import { PluginTopic } from "@loft/domain/Change";
import { NOTHING_KNOWN } from "@loft/domain/ConnectionStatus";
import { PluginId } from "@loft/domain/Plugin";
import { ThreadId } from "@loft/domain/Thread";
import { ChatRpcs } from "@loft/plugin-chat/ChatRpcs";
import { ConnectionId } from "@loft/plugin-chat/contract/Chat";
import type { Rule } from "@loft/plugin-chat/rules";
import { TelegramRpcs } from "@loft/plugin-telegram/TelegramRpcs";
import { ZoneId } from "@loft/domain/Zone";
import { flushSync } from "react-dom";
import { beforeAll, expect, it } from "vite-plus/test";

// The rules of a chat: whom and what they are about is found by name, and so is the thread that a chat goes to.

const BOT = ConnectionId.make("telegram:7");
const place = (name: string) => ({ _tag: "Place", place: `telegram:-${name}` }) as const;
const known = [
  { about: place("Family"), name: "Family", kind: null },
  { about: place("Testers"), name: "Testers", kind: null },
  { about: { _tag: "Person", userId: "8" } as const, name: "Anna Kovalenko", kind: "stranger" as const },
];
let rules: ReadonlyArray<Rule> = [];

let app: Awaited<ReturnType<typeof openApp>>;
beforeAll(async () => {
  app = await openApp(["Tide tables", "Lost bugs", "Weather"], (loft) => {
    loft.answer("plugins.watch", () => [
      [
        { ...coding, id: PluginId.make("chat"), name: "Chats" },
        { ...coding, id: PluginId.make("telegram"), name: "Telegram" },
      ],
    ]);
    loft.answerFor("telegram", TelegramRpcs, { bots: () => [] });
    loft.answerFor("chat", ChatRpcs, {
      list: () => [
        {
          id: BOT,
          name: "@tide_bot",
          serviceName: "Telegram",
          zoneId: ZoneId.make("zone"),
          status: NOTHING_KNOWN,
          owner: { userId: "1", name: "Mira" },
          hasGroups: true,
          newGroups: [],
        },
      ],
      asks: () => null,
      rules: () => ({
        rules,
        known,
        threads: [{ place: place("Testers").place, threadId: ThreadId.make("Lost bugs") }],
      }),
      saveRule: ({ about, says }) => {
        rules = [{ about, says }];
      },
    });
  });
  window.history.pushState(null, "", "/?settings=telegram");
  await app.press("More for @tide_bot");
  await app.press("Rules…");
  await app.until("the rules", () => rows().length === 9);
});

const rows = () => allHere("[role=listbox][aria-label=Rules] [role=option]");
const names = () => rows().map((row) => row.firstElementChild?.textContent);
const chosen = () => rows().find((row) => row.getAttribute("aria-selected") === "true")?.firstElementChild?.textContent;
const FIND = "Find a chat or a person";
/** Writes into a field of whatever lies on top: the rules lie over the settings, and a list over them. */
const find = async (name: string, words: string) => {
  const field = () => allHere("input").find((one) => one.getAttribute("aria-label") === name);
  await app.until(name, () => field() !== undefined);
  const found = field();
  if (!(found instanceof HTMLInputElement)) {
    throw new Error(`${name} is no field`);
  }
  flushSync(() => {
    found.focus();
    typeInto(found, words);
  });
  return found;
};

it("finds a chat or a person by name, and goes there with the arrows and Enter", async () => {
  expect(names()).toEqual([
    "Everywhere",
    "Direct chats",
    "You",
    "Members",
    "Guests",
    "People from outside",
    "Family",
    "Testers",
    "Anna Kovalenko",
  ]);
  expect(chosen()).toBe("Everywhere");
  const field = await find(FIND, "test");
  await app.until("the one", () => names().join() === "Testers");
  app.key("Enter", { on: field });
  await app.until("its rule", () => chosen() === "Testers");
  expect(oneHere('[aria-label="Hands reports to"]')).not.toBeNull();
  await find(FIND, "nobody");
  await app.until("nothing", () => names().length === 0);
  // What was chosen stays beside it.
  expect(oneHere('[aria-label="Hands reports to"]')).not.toBeNull();
  await find(FIND, "a");
  await app.until("several", () => names().length > 2);
  app.key("ArrowDown", { on: field });
  app.key("Enter", { on: field });
  await app.until("the second one", () => chosen() === names()[1]);
});

/** Where a message goes in the end, and which rule says so. */
const goesToNow = () => allHere("dt").find((one) => one.textContent === "Sends to")?.nextElementSibling?.textContent;
it("says that a rule for a person splits no chat that has one thread", async () => {
  rules = [
    { about: place("Testers"), says: { goesTo: { _tag: "Thread", threadId: ThreadId.make("Weather") } } },
    { about: { _tag: "Person", userId: "8" }, says: { goesTo: "newThread" } },
  ];
  app.server.tell("changes.watch", [[PluginTopic.make("chat/connections")]]);
  app.key("Enter", { on: await find(FIND, "anna") });
  await app.until("their rule", () => chosen() === "Anna Kovalenko");
  await app.until("what it means", () => document.body.textContent.includes("Doesn’t apply in chats"));
  const choose = async (field: string, name: string) => {
    oneHere(`[aria-label="${field}"]`)?.click();
    const option = () => allHere("[role=option]").find((one) => one.textContent === name);
    await app.until(name, () => option() !== undefined);
    option()?.click();
  };
  await choose("Who writes", "Anna Kovalenko");
  await choose("Where", "Testers");
  const chosenThread = await app
    .until("the thread of the chat", () => goesToNow()?.startsWith("Thread") === true)
    .then(goesToNow);
  await choose("Where", "Family");
  await app.until("the one of the group", () => goesToNow() !== chosenThread);
  expect([chosenThread, goesToNow()]).toEqual(["Thread “Weather” Testers", "One thread for this chat Everywhere"]);
});

const groups = () => allHere('[aria-label="Threads and projects"] [role=group]');
it("chooses a thread by its name, those of the chat first, with the project beside it", async () => {
  rules = [{ about: place("Testers"), says: { goesTo: { _tag: "Thread", threadId: ThreadId.make("Weather") } } }];
  app.server.tell("changes.watch", [[PluginTopic.make("chat/connections")]]);
  const field = await find(FIND, "test");
  app.key("Enter", { on: field });
  await app.until("the thread", () => oneHere('[aria-label="Thread: Weather"]') !== null);
  oneHere('[aria-label="Thread: Weather"]')?.click();
  await app.until("the threads", () => groups().length === 2);
  expect(groups().map((group) => group.getAttribute("aria-label"))).toEqual(["In this chat", "Other threads"]);
  expect(groups()[0]?.textContent).toContain("Lost bugs");
  expect(groups()[1]?.textContent).toContain("Tide tables");
  expect(groups()[1]?.textContent).not.toContain("Lost bugs");
  await find("Find a thread", "tide");
  await app.until("the one", () => groups().length === 1);
  oneHere('[aria-label="Threads and projects"] [role=option]')?.click();
  await app.until("it to be saved", () => JSON.stringify(rules).includes("Tide tables"));
  await app.until("it to be shown", () => oneHere('[aria-label="Thread: Tide tables"]') !== null);
});
