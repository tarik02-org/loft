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
import * as Equal from "effect/Equal";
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
let rules: ReadonlyArray<Rule> = [{ about: place("Family"), says: { listensTo: "me" } }];
const testers = () => rules.find(({ about }) => about._tag === "Place" && about.place === place("Testers").place)?.says;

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
          status: { ...NOTHING_KNOWN, state: { _tag: "Busy" as const, says: "Reconnecting" } },
          owner: { userId: "1", name: "Mira" },
          hasGroups: true,
          newGroups: testers()?.listensTo === undefined ? [{ place: place("Testers").place, name: "Testers" }] : [],
        },
      ],
      asks: () => null,
      rules: () => ({
        rules,
        known,
        threads: [{ place: place("Testers").place, threadId: ThreadId.make("Lost bugs") }],
      }),
      listen: ({ place: group, to }) => {
        rules = [...rules, { about: { _tag: "Place", place: group }, says: { listensTo: to } }];
      },
      saveRule: ({ about, says }) => {
        rules = [{ about, says }, ...rules.filter((one) => !Equal.equals(about, one.about))];
      },
    });
  });
  window.history.pushState(null, "", "/connections");
  await app.touch("@tide_bot");
  await app.sees("Who should it listen to there?");
});

const card = (name: string) => oneHere(`section[aria-label="${name}"]`);
const change = async (name: string, label: string) => {
  const button = () => [...(card(name)?.querySelectorAll("button") ?? [])].find((one) => one.textContent === label);
  await app.until(label, () => button() !== undefined);
  button()?.click();
  await app.until(label, () => button()?.getAttribute("aria-pressed") === "true");
};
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
};

it("answers a pending group and edits just that chat inline", async () => {
  expect(app.asksSomething()).toBe(false);
  expect(oneHere("nav[aria-label=Pages] a[href*=connections]")?.textContent).toContain("Needs your attention");
  await app.until("the rules", () => card("Family") !== null);
  expect(card("Testers")).toBeNull();
  await app.touch("Everyone here");
  await app.until("the group", () => card("Testers") !== null);
  expect(testers()?.listensTo).toBe("everybody");
  expect(oneHere("nav[aria-label=Pages] a[href*=connections]")?.textContent).toBe("Connections");
  await find("Find a chat", "test");
  await app.until("the match", () => card("Family") === null);
  expect(card("Testers")?.querySelector('[aria-label="Hands reports to"]')).not.toBeNull();
  await change("Testers", "Only me");
  await change("Testers", "Batched");
  await app.until("both changes", () => testers()?.listensTo === "me" && typeof testers()?.hears === "object");
  expect(card("Testers")?.textContent).toContain("Every 10 minutes");
  await change("Testers", "Default");
  await app.until("only the group access rule", () => testers()?.hears === undefined);
  expect(testers()).toEqual({ listensTo: "me" });
});

const reads = () => allHere("dt").find((one) => one.textContent === "Reads")?.nextElementSibling?.textContent;
it("distinguishes direct chat defaults from the general rule", async () => {
  await app.press("Defaults & setup");
  await change("Everywhere", "Nothing");
  await app.press("Chats & channels");
  await find("Find a chat", "direct");
  await change("Direct chats", "Mentions");
  await app.until("the override", () => reads() === "Mentions Direct chats");
  await change("Direct chats", "Default");
  await app.until("the direct chat default", () => reads() === "Everything, right away Direct chats");
  expect(rules.find(({ about }) => about._tag === "Everywhere")?.says.hears).toBe("nothing");
});

/** Where a message goes in the end, and which rule says so. */
const goesToNow = () => allHere("dt").find((one) => one.textContent === "Sends to")?.nextElementSibling?.textContent;
it("says that a rule for a person splits no chat that has one thread", async () => {
  rules = [
    {
      about: place("Testers"),
      says: { listensTo: "everybody", goesTo: { _tag: "Thread", threadId: ThreadId.make("Weather") } },
    },
    { about: { _tag: "Person", userId: "8" }, says: { goesTo: "newThread" } },
  ];
  app.server.tell("changes.watch", [[PluginTopic.make("chat/connections")]]);
  await app.press("People & access");
  await find("Find a person", "anna");
  await app.until("their rule", () => card("Anna Kovalenko") !== null && card("Guests") === null);
  await app.until("what it means", () => document.body.textContent.includes("Doesn’t apply in chats"));
  const choose = async (field: string, name: string) => {
    oneHere(`[aria-label="${field}"]`)?.click();
    const option = () => allHere("[role=option]").find((one) => one.textContent === name);
    await app.until(name, () => option() !== undefined);
    option()?.click();
  };
  await choose("Who writes", "Anna Kovalenko");
  await choose("Permission level", "Read only");
  await app.until("the permission of the person", () =>
    allHere("dd").some((one) => one.textContent === "Read only Anna Kovalenko"),
  );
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
  rules = [
    {
      about: place("Testers"),
      says: { listensTo: "everybody", goesTo: { _tag: "Thread", threadId: ThreadId.make("Weather") } },
    },
  ];
  app.server.tell("changes.watch", [[PluginTopic.make("chat/connections")]]);
  await app.press("Chats & channels");
  await find("Find a chat", "test");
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
