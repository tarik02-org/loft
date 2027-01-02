import { typeInto } from "./draw.ts";
import { allHere, oneHere, openApp } from "./app.ts";
import { coding } from "./runningPlugin.ts";

import { PluginTopic } from "@loft/domain/Change";
import { NOTHING_KNOWN } from "@loft/domain/ConnectionStatus";
import { PluginId } from "@loft/domain/Plugin";
import { ThreadId } from "@loft/domain/Thread";
import { threadOf } from "@loft/domain/testing/threads";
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
  ...Array.from({ length: 1248 }, (_, index) => ({
    about: { _tag: "Person", userId: `user-${index}` } as const,
    name: `Visitor ${index}`,
    kind: "guest" as const,
  })),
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
  const button = () =>
    [...(card(name)?.querySelectorAll<HTMLButtonElement>("button[aria-pressed]") ?? [])].find(
      (one) => one.textContent === label,
    );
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

const close = async (label: string) => {
  await app.press(label);
  await app.until("the dialog to close", () => !app.asksSomething());
};

it("answers a pending group and saves the chat rule only on request", async () => {
  expect(app.asksSomething()).toBe(false);
  expect(oneHere("nav[aria-label=Pages] a[href*=connections]")?.textContent).toContain("Needs your attention");
  await app.sees("Family");
  expect(card("Family")).toBeNull();
  expect(card("Testers")).toBeNull();
  await app.touch("Everyone here");
  await app.touch("Testers");
  expect(testers()?.listensTo).toBe("everybody");
  expect(oneHere("nav[aria-label=Pages] a[href*=connections]")?.textContent).toBe("Connections");

  await app.until("the rule dialog", app.asksSomething);
  expect(card("Testers")?.querySelector('[aria-label="Hands reports to"]')).not.toBeNull();
  await change("Testers", "Only me");
  await change("Testers", "Batched");
  expect(testers()).toEqual({ listensTo: "everybody" });
  expect(card("Testers")?.textContent).toContain("Every 10 minutes");
  await close("Save");
  expect(testers()).toEqual({ listensTo: "me", hears: { _tag: "Bundled", minutes: 10 } });
  await app.touch("Testers");
  await change("Testers", "Default");
  await close("Save");
  await app.until("only the group access rule", () => testers()?.hears === undefined);
  expect(testers()).toEqual({ listensTo: "me" });
});

const choose = async (field: string, name: string) => {
  oneHere(`[aria-label="${field}"]`)?.click();
  const option = () => allHere("[role=option]").find((one) => one.textContent === name);
  await app.until(name, () => option() !== undefined);
  option()?.click();
};

const reads = () => allHere("dt").find((one) => one.textContent === "Reads")?.nextElementSibling?.textContent;
it("distinguishes direct chat defaults from the general rule", async () => {
  await app.press("Defaults & setup");
  await app.touch("Everywhere");
  await change("Everywhere", "Nothing");
  await close("Save");
  await app.press("Chats & channels");
  await app.touch("Direct chats");
  await change("Direct chats", "Mentions");
  await app.until("the override", () => reads() === "Mentions Direct chats");
  await change("Direct chats", "Default");
  await app.until("the direct chat default", () => reads() === "Everything, right away Direct chats");
  await close("Cancel");
  expect(rules.find(({ about }) => about._tag === "Everywhere")?.says.hears).toBe("nothing");
});

/** Where a message goes in the end, and which rule says so. */
const goesToNow = () => allHere("dt").find((one) => one.textContent === "Sends to")?.nextElementSibling?.textContent;
it("says that a rule for a person splits no chat that has one thread", async () => {
  rules = [
    {
      about: place("Testers"),
      says: { listensTo: "everybody", may: "ask", goesTo: { _tag: "Thread", threadId: ThreadId.make("Weather") } },
    },
    { about: { _tag: "Person", userId: "8" }, says: { goesTo: "newThread" } },
  ];
  app.server.tell("changes.watch", [[PluginTopic.make("chat/connections")]]);
  await app.press("People & access");
  await app.touch("Anna Kovalenko");
  await app.until("their rule", () => card("Anna Kovalenko") !== null && card("Guests") === null);
  await app.until("what it means", () => document.body.textContent.includes("Doesn’t apply in chats"));
  await app.until("outside", () => allHere("dd").some((one) => one.textContent === "Nothing People from outside"));
  await choose("Permission level", "Read only");
  await app.until("the permission of the person", () =>
    allHere("dd").some((one) => one.textContent === "Read only Anna Kovalenko"),
  );
  await choose("Where", "Testers");
  const chosenThread = await app
    .until("the thread of the chat", () => goesToNow()?.startsWith("Thread") === true)
    .then(goesToNow);
  expect(allHere("dd")[0]?.textContent).toBe("Read only, and no more than Ask first Anna Kovalenko · Testers");
  await choose("Where", "Family");
  await app.until("the one of the group", () => goesToNow() !== chosenThread);
  expect([chosenThread, goesToNow()]).toEqual(["Thread “Weather” Testers", "One thread for this chat Everywhere"]);
  await close("Cancel");
  expect(rules[1]?.says.may).toBeUndefined();
});

const groups = () => allHere('[aria-label="Threads and projects"] [role=group]');
it("chooses a thread by its name, those of the chat first, with the project beside it", async () => {
  rules = [
    {
      about: place("Testers"),
      says: { listensTo: "everybody", project: null, goesTo: { _tag: "Thread", threadId: ThreadId.make("Weather") } },
    },
  ];
  app.server.tell("changes.watch", [[PluginTopic.make("chat/connections")]]);
  await app.press("Chats & channels");
  await app.touch("Testers");
  await app.until("the thread", () => oneHere('[aria-label="Thread: Weather"]') !== null);
  expect(oneHere('[aria-label="Project"]')).toBeNull();
  expect(allHere("dt").some((one) => one.textContent === "Project")).toBe(false);
  oneHere('[aria-label="Thread: Weather"]')?.click();
  await app.until("the threads", () => groups().length === 2);
  expect(groups().map((group) => group.getAttribute("aria-label"))).toEqual(["In this chat", "Other threads"]);
  expect(groups()[0]?.textContent).toContain("Lost bugs");
  expect(groups()[1]?.textContent).toContain("Tide tables");
  expect(groups()[1]?.textContent).not.toContain("Lost bugs");
  await find("Find a thread", "tide");
  await app.until("the one", () => groups().length === 1);
  oneHere('[aria-label="Threads and projects"] [role=option]')?.click();

  await app.until("it to be shown", () => oneHere('[aria-label="Thread: Tide tables"]') !== null);
  await close("Save");
  expect(JSON.stringify(rules)).toContain("Tide tables");
  expect(testers()?.project).toBeNull();
  await app.touch("Testers");
  await app.until("the reopened editor", () => oneHere('[aria-label="Thread: Tide tables"]') !== null);
  await choose("Sends to", "One thread for this chat");
  await app.until("previous project", () => oneHere('[aria-label="Project"]')?.textContent === "Same as the workspace");
  await close("Cancel");
});

it("pages the directory and opens just one editor, even beyond the first thousand people", async () => {
  await app.press("People & access");
  expect(app.buttonsSaying("Visitor ")).toHaveLength(0);
  await app.touch("All known people");
  await app.until("the directory", app.asksSomething);
  expect(allHere("[role=dialog] button").filter((one) => one.textContent.includes("Visitor "))).toHaveLength(20);
  await app.press("Next");
  expect(document.activeElement?.closest("[role=dialog]")).not.toBeNull();
  expect(allHere("[role=dialog] button").filter((one) => one.textContent.includes("Visitor 0"))).toHaveLength(0);
  await find("Find a person", "visitor 1247");
  await app.touch("Visitor 1247");
  expect(allHere('[aria-label="Permission level"]')).toHaveLength(1);
  expect(allHere("dd")[0]?.textContent).toBe("Nothing Guests");
  await change("Visitor 1247", "Mentions");
  await close("Cancel");
  expect(app.buttonsSaying("Visitor ")).toHaveLength(0);
  await app.press("Add rule");
  await find("Find a person", "visitor 1247");
  expect(oneHere('[data-slot="menu-popup"] [aria-label="Find a person"]')).not.toBeNull();
  expect(allHere("[role=menuitem]")).toHaveLength(1);
  expect(oneHere('[role=menuitem] [aria-hidden="true"]')?.textContent).toBe("V1");
  expect(oneHere("[role=menuitem]")?.textContent).toContain("Telegram · Guest · user-1247");
  await app.touch("Visitor 1247");
  app.server.withhold("chat/saveRule");
  await change("Visitor 1247", "Mentions");
  await app.press("Save");
  await app.until("saving", () => oneHere("[role=dialog] button:disabled") !== null);
  app.server.giveNow("chat/saveRule");
  await app.until("saved", () => !app.asksSomething());
  await app.touch("Visitor 1247");
  await change("Visitor 1247", "Default");
  await close("Save");
  expect(app.buttonsSaying("Visitor ")).toHaveLength(0);
  await app.press("Add rule");
  await find("Find a person", "per");
  await app.until(
    "no matching name",
    () => oneHere('[data-slot="menu-popup"]')?.textContent.includes("No results") === true,
  );
  app.key("Escape", { on: oneHere('[aria-label="Find a person"]') });
  await app.until("menu closed", () => oneHere("[role=menu]") === null);
});

it("does not give a direct chat's limit to Everywhere", async () => {
  rules = [{ about: { _tag: "Direct" }, says: { may: "nothing" } }];
  app.server.tell("changes.watch", [[PluginTopic.make("chat/connections")]]);
  await app.press("Chats & channels");
  await app.sees("Members: Nothing");
  await app.press("Defaults & setup");
  expect(app.buttonsSaying("Everywhere")[0]?.textContent).not.toContain("Members: Nothing");
});

it("does not save over a revoked level while editing what a chat reads", async () => {
  const about = place("Family");
  rules = [{ about, says: { may: "read", listensTo: "everybody" } }];
  app.server.tell("changes.watch", [[PluginTopic.make("chat/connections")]]);
  await app.press("Chats & channels");
  await app.sees("Members: Read only");
  await app.touch("Family");
  await change("Family", "Mentions");
  rules = [{ about, says: { may: "nothing", listensTo: "everybody" } }];
  app.server.tell("changes.watch", [[PluginTopic.make("chat/connections")]]);
  await app.until(
    "the new limit",
    () => app.buttonsSaying("Family")[0]?.textContent.includes("Members: Nothing") === true,
  );
  expect((await app.button("Save")).matches(":disabled")).toBe(true);
  await close("Cancel");
});

it("looks up older destinations before opening an editor", async () => {
  await app.press("Chats & channels");
  app.server.answer("threads.some", () => [threadOf("archived", { title: "First tide" })]);
  rules = [{ about: place("Family"), says: { goesTo: { _tag: "Thread", threadId: ThreadId.make("archived") } } }];
  app.server.tell("changes.watch", [[PluginTopic.make("chat/connections")]]);
  await app.until("a destination", () => app.buttonsSaying("Family")[0]?.textContent.includes("Thread “") === true);
  expect(app.buttonsSaying("Family")[0]?.textContent).toContain("Thread “First tide”");
});
