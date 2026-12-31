import type { ProjectId } from "@loft/domain/Project";
import { passing, waitUntil } from "@loft/domain/testing/waiting";
import type { ThreadId } from "@loft/domain/Thread";
import { expect, it } from "@effect/vitest";
import * as ChatThread from "effect/chat/ChatThread";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";

import { ANNA, QUAY } from "../src/testing/quay.ts";
import { reply } from "./chatHost.ts";
import type { ChatHost } from "./chatHost.ts";
import { begin, linked, notesIn, numberOf, said, textsIn } from "./chatSteps.ts";

// What people report in a place goes to a project that the person has named, and what comes of it goes back.

const SUMMARY = "The app closes when a photo is chosen";
const TITLE = "Closes on photos";
/** That what is reported in the channel of a place goes to a project. */
const goesTo = Effect.fnUntraced(function* (chat: ChatHost, below: ChatThread.ChatThread, reportsTo: ProjectId | null) {
  const { channel } = yield* chat.tieAt(QUAY, below);
  yield* Effect.orDie(chat.store.rules.set(QUAY, { about: { _tag: "Place", place: channel }, says: { reportsTo } }));
});
/** Anna reports something in a channel of which that is said, and its agent has it. */
const reported = Effect.gen(function* () {
  const { quay, chat, direct } = yield* linked();
  const product = yield* chat.project("Product");
  const pier = yield* begin(chat, quay, "Pier", "It closes when I choose a photo", ANNA);
  yield* goesTo(chat, pier.place, product);
  const first = yield* numberOf(chat, pier.threadId, "It closes");
  return { quay, chat, direct, product, pier, first };
});
/** The same, handed on. */
const handedOn = Effect.gen(function* () {
  const all = yield* reported;
  const { chat, pier, first } = all;
  const { asked, said: told } = yield* chat.reports(pier.threadId, {
    messages: [first],
    summary: SUMMARY,
    title: TITLE,
  });
  const own = yield* chat.heardBy(SUMMARY);
  yield* chat.answers(pier.threadId, reply(pier.name, "Passed on"));
  yield* said(chat, all.quay, pier.place, 1);
  return { ...all, asked, told, own };
});
const newsIn = (chat: ChatHost, id: ThreadId, count: number) =>
  notesIn(chat, id).pipe(
    passing("1 second"),
    waitUntil(`${count} news`, (all) => all.length >= count),
  );

it.effect("begins a thread of the project with their words, for which nobody of the place stands", () =>
  Effect.gen(function* () {
    const { chat, product, pier, asked, told, own } = yield* handedOn;
    expect(asked).toMatchObject([{ target: "Product", category: "read" }]);
    expect(asked[0]).not.toHaveProperty("isForPerson");
    expect(told).toContain("handed on");
    expect(told).not.toContain("Product");
    expect(yield* chat.projectOf(own)).toBe(product);
    expect(yield* chat.askedBy(own)).toBeUndefined();
    const [first] = yield* chat.toldTo(own);
    expect(first).toMatchObject({
      from: "outside",
      text: SUMMARY,
      report: { at: expect.any(Number) },
      via: { name: "#Pier in Quay" },
      before: [{ writer: { id: ANNA }, text: "It closes when I choose a photo" }],
    });
    // The place stays with its agent, and the other one cannot write there.
    expect((yield* Effect.orDie(chat.store.ties.ofThread(own))).length).toBe(0);
    expect((yield* chat.tieAt(QUAY, pier.place)).threadId).toBe(pier.threadId);
  }),
);

it.effect("takes the files of its messages along, also those of a batch that were not fetched there", () =>
  Effect.gen(function* () {
    const { quay, chat } = yield* linked();
    const product = yield* chat.project("Product");
    const channel = yield* quay.channelNamed("Loud");
    const about = { _tag: "Place", place: ChatThread.toString(channel) } as const;
    const says = { hears: { _tag: "Bundled", minutes: 1 }, reportsTo: product } as const;
    yield* Effect.orDie(chat.store.rules.set(QUAY, { about, says }));
    yield* quay.sends(channel, "", ["shot.png", "log.txt"], ANNA);
    yield* TestClock.adjust("2 minutes");
    const id = yield* chat.heardBy("This is what people said in #Loud");
    const number = (yield* chat.toldTo(id))[0]?.before?.[0]?.message;
    yield* chat.reports(id, { messages: [number], summary: SUMMARY, title: TITLE });
    const own = yield* chat.heardBy(SUMMARY);
    const [first] = yield* chat.toldTo(own);
    expect(yield* chat.filesTo(id)).toEqual(["shot.png"]);
    expect(yield* chat.filesTo(own)).toEqual(["shot.png", "log.txt"]);
    expect(first?.before).toMatchObject([
      { writer: { id: ANNA }, text: "", files: [{ name: "shot.png" }, { name: "log.txt", id: expect.any(String) }] },
    ]);
  }),
);

it.effect("finds a message of the channel from a conversation below it that was told of it", () =>
  Effect.gen(function* () {
    const { quay, chat } = yield* linked();
    const product = yield* chat.project("Product");
    const threadId = yield* chat.threadIn(yield* chat.project("Pier"));
    const channel = yield* quay.channelNamed("Loud");
    const about = { _tag: "Place", place: ChatThread.toString(channel) } as const;
    const says = {
      hears: { _tag: "Bundled", minutes: 60 },
      goesTo: { _tag: "Thread", threadId },
      reportsTo: product,
    } as const;
    yield* Effect.orDie(chat.store.rules.set(QUAY, { about, says }));
    yield* quay.sends(channel, "It closes when I choose a photo", "shot.png", ANNA);
    yield* quay.says(channel, "Somebody should know", { by: ANNA, mentionsSelf: true });
    yield* chat.heardBy("Somebody should know");
    const number = yield* numberOf(chat, threadId, "It closes");
    const { said: told } = yield* chat.reports(threadId, { messages: [number], summary: SUMMARY, title: TITLE });
    const own = yield* chat.heardBy(SUMMARY);
    expect(told).toContain("handed on");
    expect((yield* chat.toldTo(own))[0]?.before).toMatchObject([
      { writer: { id: ANNA }, text: "It closes when I choose a photo", files: [{ name: "shot.png" }] },
    ]);
  }),
);

it.effect("hands each message on once, and what is said later below it to the same thread", () =>
  Effect.gen(function* () {
    const { quay, chat, pier, first, own } = yield* handedOn;
    yield* quay.says(pier.place, "Only with large ones", { by: ANNA });
    yield* chat.heardBy("Only with large ones");
    const later = yield* numberOf(chat, pier.threadId, "Only with large ones");
    const again = yield* chat.reports(pier.threadId, { messages: [first], summary: SUMMARY, title: "Another" });
    yield* chat.answers(own, "I look");
    const more = yield* chat.reports(pier.threadId, { messages: [first, later], summary: "Large photos only" });
    expect(yield* chat.heardBy("Large photos only")).toBe(own);
    expect(again.said).toContain("handed on before");
    expect(more.said).toContain("It is handed on");
    const words = (yield* chat.toldTo(own)).map(({ before = [] }) => before.map(({ text }) => text));
    expect(words).toEqual([["It closes when I choose a photo"], ["Only with large ones"]]);
    expect((yield* chat.titles).filter((title) => [TITLE, "Another"].includes(title))).toEqual([TITLE]);
  }),
);

it.effect("tells the agent of the place what the other one writes for the people, once and nothing else of it", () =>
  Effect.gen(function* () {
    const { quay, chat, pier, own } = yield* handedOn;
    yield* chat.says(own, "The key of the store is at the office");
    const { asked } = yield* chat.answersReport(own, "It is mended with the next version.");
    yield* chat.answers(own, "All of it is done, by way of the secret door");
    const news = yield* newsIn(chat, pier.threadId, 1);
    yield* chat.answers(pier.threadId, reply(pier.name, "Mended with the next version"));
    yield* said(chat, quay, pier.place, 2);
    yield* TestClock.adjust("5 minutes");
    expect(asked).toMatchObject([{ target: "#Pier", detail: "It is mended with the next version." }]);
    expect(news.join()).toContain("It is mended with the next version.");
    expect((yield* notesIn(chat, pier.threadId)).length).toBe(1);
    expect(news.join()).not.toMatch(/office|secret door|Product/);
    expect(yield* chat.levelsOf(pier.threadId)).toHaveLength(1);
    expect(yield* textsIn(quay, pier.place)).toEqual(["Passed on", "Mended with the next version"]);
  }),
);

it.effect("says that it waits for the person, never what for, and that it is done where nothing was written", () =>
  Effect.gen(function* () {
    const { quay, chat, direct, pier, own } = yield* handedOn;
    const action = { kind: "command.run", target: "the vault", detail: "open the vault" } as const;
    const id = yield* chat.asks(own, { _tag: "Approval", action });
    const [waits] = yield* newsIn(chat, pier.threadId, 1);
    expect(waits).toContain("It waits for the person");
    expect(waits).not.toContain("vault");
    // Its card is nowhere in the chat: it is in Loft.
    expect((yield* textsIn(quay, pier.place)).join()).not.toContain("vault");
    expect((yield* textsIn(quay, direct)).join()).not.toContain("vault");
    yield* chat.answers(pier.threadId, reply(pier.name, "It waits"));
    yield* chat.answerInApp(id, { _tag: "Declined" });
    yield* chat.answers(own, "Then I leave it");
    const news = yield* newsIn(chat, pier.threadId, 2);
    expect(news.at(-1)).toContain("is done for now");
    expect(news.join()).not.toContain("Then I leave it");
  }),
);

it.effect("says that it waits where too much was reported, and goes on by itself once there is room", () =>
  Effect.gen(function* () {
    const { chat, pier, first } = yield* reported;
    yield* chat.letReports(0);
    const input = { messages: [first], summary: SUMMARY, title: TITLE };
    const { said: told } = yield* chat.reports(pier.threadId, input, "one call");
    expect(told).toContain("It is kept and waits");
    expect(yield* chat.titles).not.toContain(TITLE);
    yield* chat.letReports(1);
    const own = yield* chat.heardBy(SUMMARY);
    expect((yield* chat.toldTo(own))[0]?.before).toMatchObject([{ text: "It closes when I choose a photo" }]);
  }),
);

it.effect("goes on after its server has ended", () =>
  Effect.gen(function* () {
    const { chat, pier, first } = yield* reported;
    yield* chat.letReports(0);
    yield* chat.reports(pier.threadId, { messages: [first], summary: SUMMARY, title: TITLE });
    yield* chat.answers(pier.threadId, reply(pier.name, "It waits"));
    yield* chat.stop;
    yield* chat.letReports(1);
    yield* chat.start();
    const own = yield* chat.heardBy(SUMMARY);
    yield* chat.answers(own, "Done");
    expect((yield* newsIn(chat, pier.threadId, 1)).join()).toContain("is done for now");
  }),
);

it.effect("hands on nothing where the person has not said it, or no more", () =>
  Effect.gen(function* () {
    const { quay, chat, pier, own } = yield* handedOn;
    const dock = yield* begin(chat, quay, "Dock", "The light is out", ANNA);
    const number = yield* numberOf(chat, dock.threadId, "The light");
    const none = yield* chat.reports(dock.threadId, { messages: [number], summary: "No light", title: "No light" });
    expect(none).toMatchObject({ asked: [], said: expect.stringContaining("has not said where reports") });
    expect(yield* chat.hasTools(dock.threadId, "chat-reports")).toBe(false);
    expect(yield* chat.hasTools(pier.threadId, "chat-reports")).toBe(true);
    expect(yield* chat.hasTools(own, "chat-reports")).toBe(true);
    // Of another place than the turn is from it cannot speak, whatever somebody writes there.
    const strange = yield* chat.reports(dock.threadId, { messages: ["1", number], summary: "Both", title: "Both" });
    expect(strange.said).toContain("Give the numbers");
    yield* goesTo(chat, pier.place, null);
    expect((yield* chat.answersReport(own, "Mended")).said).toContain("has ended that since");
  }),
);

it.effect("asks the person each time where the project always wants that", () =>
  Effect.gen(function* () {
    const { chat, pier, first } = yield* reported;
    yield* chat.askForReports;
    const { asked } = yield* chat.reports(pier.threadId, { messages: [first], summary: SUMMARY, title: TITLE });
    expect(asked).toMatchObject([{ target: "Product", isForPerson: true }]);
  }),
);

it.effect("has the place below a message for its agent, where the channel is read in batches", () =>
  Effect.gen(function* () {
    const { quay, chat } = yield* linked();
    const product = yield* chat.project("Product");
    const channel = yield* quay.channelNamed("Pier");
    const place = ChatThread.toString(channel);
    const says = { reportsTo: product, hears: { _tag: "Bundled", minutes: 5 } } as const;
    yield* Effect.orDie(chat.store.rules.set(QUAY, { about: { _tag: "Place", place }, says }));
    yield* quay.says(channel, "Photos do not open", { by: ANNA });
    yield* TestClock.adjust("6 minutes");
    const reader = yield* chat.heardBy("This is what people said");
    expect((yield* chat.toldTo(reader))[0]?.text).toContain("chat-reports__report");
    const number = yield* numberOf(chat, reader, "Photos do not open");
    yield* chat.reports(reader, { messages: [number], summary: SUMMARY, title: TITLE });
    const own = yield* chat.heardBy(SUMMARY);
    yield* chat.answers(reader, reply("nobody", ""));
    yield* chat.answersReport(own, "Mended");
    yield* newsIn(chat, reader, 2);
    const below = (yield* Effect.orDie(chat.store.ties.ofThread(reader))).find((tie) => tie.place !== tie.channel);
    yield* chat.answers(reader, reply(below?.name ?? "", "It is mended"));
    yield* said(chat, quay, ChatThread.make("quay", (below?.place ?? "").replace("quay:", "")), 1);
    expect(yield* textsIn(quay, channel)).toEqual([]);
  }),
);
