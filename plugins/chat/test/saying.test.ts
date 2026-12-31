import { passing, stays, waitUntil } from "@loft/domain/testing/waiting";
import type { ThreadId } from "@loft/domain/Thread";
import { describe, expect, it } from "@effect/vitest";
import * as ChatThread from "effect/chat/ChatThread";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";

import { ConnectionId } from "../src/contract/Chat.ts";
import { ANNA, makeQuay, QUAY } from "../src/testing/quay.ts";
import type { Quay } from "../src/testing/quay.ts";
import { ELSEWHERE, forward, idOf, reply } from "./chatHost.ts";
import type { ChatHost } from "./chatHost.ts";
import {
  also,
  begin,
  doneWith,
  lastShown,
  linked,
  notesIn,
  numberOf,
  said,
  saidIn,
  textsIn,
  together,
} from "./chatSteps.ts";

// What agents say to places: what goes where, for whom, and that it gets there once, whatever ends in between.

describe("where it goes", () => {
  it.effect("goes to the place that the agent names, and nothing of what it writes beside that", () =>
    Effect.gen(function* () {
      const { quay, chat, pier, dock, threadId } = yield* together();
      yield* quay.says(pier.place, "Tell the dock");
      yield* chat.heardBy("Tell the dock");
      yield* chat.answers(threadId, `Only for Loft. ${reply("Dock", "It is open")}\n${reply(pier.name, "Told")}`);
      yield* said(chat, quay, pier.place, 2);
      expect(yield* textsIn(quay, pier.place)).toEqual(["It is", "Told"]);
      expect(yield* textsIn(quay, dock.place)).toEqual(["Nobody at Dock", "It is open"]);
    }),
  );

  it.effect.each([
    ["is closed right before the end of a reply", "```"],
    ["is never closed", "\n"],
  ])("sends nothing behind a reply there with a block of code that %s", ([, end]) =>
    Effect.gen(function* () {
      const { quay, chat, pier, dock, threadId } = yield* together();
      const code = "Run this:\n```\npnpm build\n";
      const text = `${reply(pier.name, `${code}${end}`)}\nOnly for Loft.\n${reply(dock.name, "It is open")}`;
      yield* quay.says(pier.place, "How do I build it?");
      yield* chat.heardBy("How do I build it?");
      yield* chat.writes(threadId, text.slice(0, text.indexOf("Loft")));
      yield* chat.answers(threadId, text);
      yield* said(chat, quay, dock.place, 2);
      expect(yield* textsIn(quay, pier.place)).toEqual(["It is", `${code}\`\`\``]);
      expect(yield* textsIn(quay, dock.place)).toEqual(["Nobody at Dock", "It is open"]);
    }),
  );

  it.effect("answers each place what was asked there, also where that comes while the agent is at the first", () =>
    Effect.gen(function* () {
      const { quay, chat, pier, dock, threadId } = yield* together();
      yield* quay.says(pier.place, "Is the crane free?");
      yield* chat.heardBy("Is the crane free?");
      yield* chat.says(threadId, reply(pier.name, "I look"));
      yield* quay.says(dock.place, "And the slip?");
      yield* chat.heardBy("And the slip?");
      yield* chat.answers(threadId, `${reply(dock.name, "The slip is")} ${reply(pier.name, "It is not")}`);
      yield* said(chat, quay, pier.place, 3);
      expect(yield* textsIn(quay, pier.place)).toEqual(["It is", "I look", "It is not"]);
      expect(yield* textsIn(quay, dock.place)).toEqual(["Nobody at Dock", "The slip is"]);
    }),
  );

  it.effect("answers a message of a channel in the thread below it, where a service has no replies", () =>
    Effect.gen(function* () {
      const { quay, chat } = yield* linked();
      yield* chat.store.rules
        .set(QUAY, { about: { _tag: "Everywhere" }, says: { goesTo: "placeThread" } })
        .pipe(Effect.orDie);
      const channel = yield* quay.channelNamed("Dock");
      const asked = idOf(yield* quay.says(channel, "Is it dry?", { mentionsSelf: true }));
      const id = yield* chat.heardBy("Is it dry?");
      const { name } = yield* chat.tieAt(QUAY, channel);
      const on = yield* numberOf(chat, id, "Is it dry?");
      yield* chat.answers(id, `${reply(name, "I look")} ${reply(name, "Dry since noon", { on })}`);
      yield* said(chat, quay, channel, 1);
      expect(yield* textsIn(quay, channel)).toEqual(["I look"]);
      expect(yield* textsIn(quay, ChatThread.make("quay", `${channel.id}/${asked}`))).toEqual(["Dry since noon"]);
    }),
  );

  it.effect("goes nowhere else at a colleague's word, and the agent is told so once", () =>
    Effect.gen(function* () {
      const { quay, chat, pier, dock, threadId } = yield* together();
      yield* chat.store.rules
        .set(QUAY, { about: { _tag: "Kind", kind: "member" }, says: { may: "asOwner" } })
        .pipe(Effect.orDie);
      yield* quay.says(pier.place, "Tell the dock", { by: ANNA });
      yield* chat.heardBy("Tell the dock");
      yield* chat.says(threadId, reply(dock.name, "Not for Anna to say"));
      yield* chat.answers(threadId, `${reply(dock.name, "Not twice")} ${reply(pier.name, "I may not")}`);
      yield* said(chat, quay, pier.place, 2);
      const notes = yield* notesIn(chat, threadId).pipe(waitUntil("the agent to be told", (all) => all.length > 0));
      const last = yield* chat.store.replies.shown(threadId);
      expect(yield* textsIn(quay, dock.place)).toEqual(["Nobody at Dock"]);
      expect(notes).toEqual([expect.stringContaining(`"${dock.name}" is not where this turn is from`)]);
      expect(last.slice(-3).map(({ state }) => state)).toEqual(["refused", "refused", "sent"]);
    }),
  );

  it.effect("forwards what others wrote at the person's word, as theirs, with its files and a link", () =>
    Effect.gen(function* () {
      const { quay, chat, pier, dock, threadId } = yield* together();
      const files = [{ name: "crane.txt", contentType: "text/plain", content: new TextEncoder().encode("Stuck") }];
      const first = idOf(yield* quay.chat.userPosts(pier.place, { text: "The crane is stuck", authorId: ANNA, files }));
      yield* quay.writes(pier.place, "Since noon", ANNA);
      yield* quay.says(pier.place, "I see");
      yield* chat.heardBy("I see");
      const [one, other] = [
        yield* numberOf(chat, threadId, "The crane is stuck"),
        yield* numberOf(chat, threadId, "Since noon"),
      ];
      yield* chat.answers(threadId, `${forward(dock.name, one, other)} ${reply(dock.name, "Can you look?")}`);
      yield* said(chat, quay, dock.place, 4);
      const all = (yield* saidIn(quay, dock.place)).slice(1);
      const shown = yield* chat.store.replies.shown(threadId);
      expect(all.map(({ text }) => text)).toEqual([
        `**[Anna in #Pier in Quay](https://quay.example/${pier.place.id}/${first})**\n\n> The crane is stuck`,
        expect.stringMatching(/^\*\*\[Anna in #Pier in Quay\]\(.*\)\*\*\n\n> Since noon$/),
        "Can you look?",
      ]);
      expect(all.map(({ attachments }) => attachments.map((file) => file.name))).toEqual([["crane.txt"], [], []]);
      expect(shown.at(-2)).toMatchObject({
        state: "sent",
        forwarded: [{ by: "Anna", messageId: first }, { by: "Anna" }],
      });
    }),
  );

  it.effect("forwards nothing from another place to a colleague who asks for it", () =>
    Effect.gen(function* () {
      const { quay, chat, pier, dock, threadId } = yield* together();
      const secret = yield* numberOf(chat, threadId, "Is the pier open?");
      yield* quay.says(dock.place, "Show me", { by: ANNA });
      yield* chat.heardBy("Show me");
      yield* chat.answers(threadId, forward(dock.name, secret));
      const refused = yield* lastShown(chat, threadId, "failed");
      expect(refused).toMatchObject({ reason: "It is from another place, or not there.", forwarded: [] });
      expect(yield* textsIn(quay, dock.place)).toEqual(["Nobody at Dock"]);
      expect(yield* textsIn(quay, pier.place)).toEqual(["It is"]);
    }),
  );

  it.effect("forwards nothing into another zone, also at the person's word", () =>
    Effect.gen(function* () {
      const shore = yield* makeQuay({ platform: "shore" });
      const SHORE = ConnectionId.make("shore:harbour");
      const { quay, chat } = yield* linked({}, { quay: shore, zoneId: ELSEWHERE });
      yield* chat.link(shore, SHORE);
      const inside = yield* begin(chat, quay, "Inside", "Only for this zone");
      yield* chat.answers(inside.threadId, reply(inside.name, "Yes"));
      yield* said(chat, quay, inside.place, 1);
      const beach = yield* also(chat, shore, inside.threadId, "Beach", SHORE);
      yield* quay.says(inside.place, "Pass it on");
      yield* chat.heardBy("Pass it on");
      yield* chat.answers(
        inside.threadId,
        forward(beach.name, yield* numberOf(chat, inside.threadId, "Only for this zone")),
      );
      const refused = yield* lastShown(chat, inside.threadId, "failed");
      expect(refused).toMatchObject({ reason: "It is in another zone." });
      expect(yield* textsIn(shore, beach.place)).toEqual(["Nobody at Beach"]);
    }),
  );

  it.effect("sends nothing as an answer to a message of another place, and tells the agent", () =>
    Effect.gen(function* () {
      const { quay, chat, pier, dock, threadId } = yield* together();
      yield* quay.says(dock.place, "And here?");
      yield* chat.heardBy("And here?");
      const elsewhere = yield* numberOf(chat, threadId, "Is the pier open?");
      yield* chat.answers(threadId, reply(dock.name, "Not to be sent", { on: elsewhere }));
      const refused = yield* lastShown(chat, threadId, "failed");
      const notes = yield* notesIn(chat, threadId).pipe(waitUntil("the agent to be told", (all) => all.length > 0));
      expect(refused).toMatchObject({ reason: "There is no such message there.", on: null });
      expect(notes).toEqual([expect.stringContaining(`There is no message "${elsewhere}" in "${dock.name}"`)]);
      expect(yield* textsIn(quay, dock.place)).toEqual(["Nobody at Dock"]);
      expect(yield* textsIn(quay, pier.place)).toEqual(["It is"]);
    }),
  );
});

const notes = (chat: ChatHost, id: ThreadId, count = 1) =>
  notesIn(chat, id).pipe(
    passing("1 second"),
    waitUntil("the agent to be told", (all) => all.length >= count),
  );
const isHeardOf = (chat: ChatHost, id: ThreadId) =>
  chat.isHeardOf(id).pipe(
    passing("1 second"),
    waitUntil("the person to be told", (is) => is),
  );

describe("what was not sent", () => {
  it.effect("goes to the person's own chat in any turn, also in one of a colleague", () =>
    Effect.gen(function* () {
      const { quay, chat, direct } = yield* linked();
      yield* quay.says(direct, "Good morning");
      const threadId = yield* chat.heardBy("Good morning");
      yield* chat.answers(threadId, reply("direct", "Good morning"));
      yield* said(chat, quay, direct, 2);
      yield* chat.automates(threadId, "The other thread is done");
      yield* chat.answers(threadId, reply("direct", "It is done"));
      yield* said(chat, quay, direct, 3);
      yield* chat.into(QUAY, threadId);
      const pier = yield* begin(chat, quay, "Pier", "Is the crane free?", ANNA);
      yield* chat.answers(threadId, `${reply(pier.name, "It is")} ${reply("direct", "Anna has the crane")}`);
      yield* said(chat, quay, direct, 4);
      expect((yield* textsIn(quay, direct)).slice(1)).toEqual(["Good morning", "It is done", "Anna has the crane"]);
      expect(yield* textsIn(quay, pier.place)).toEqual(["It is"]);
      expect(yield* notesIn(chat, threadId)).toEqual([]);
    }),
  );

  it.effect("is told to the agent whoever began the turn, once, and to the person if nothing comes of that", () =>
    Effect.gen(function* () {
      const { chat, dock, threadId } = yield* together();
      yield* chat.automates(threadId, "The other thread is done");
      yield* chat.answers(threadId, reply(dock.name, "It is done"));
      yield* chat.heardBy("was not sent");
      const before = yield* chat.isHeardOf(threadId);
      yield* chat.answers(threadId, reply(dock.name, "It is done, I said"));
      yield* isHeardOf(chat, threadId);
      const told = yield* notesIn(chat, threadId).pipe(stays((all) => all.length === 1));
      expect(before).toBe(false);
      expect(told).toEqual([expect.stringContaining("nothing can be sent")]);
      expect(yield* chat.isAtWork(threadId)).toBe(false);
    }),
  );

  it.effect("is nothing for the person where the agent says it in a place that it may write to", () =>
    Effect.gen(function* () {
      const { quay, chat, pier, dock, threadId } = yield* together();
      yield* quay.says(pier.place, "Tell the dock", { by: ANNA });
      yield* chat.heardBy("Tell the dock");
      yield* chat.answers(threadId, reply(dock.name, "Not for Anna to say"));
      yield* chat.heardBy("was not sent");
      expect(yield* chat.askedBy(threadId)).toEqual(["Anna"]);
      yield* chat.answers(threadId, reply(pier.name, "I may not"));
      yield* said(chat, quay, pier.place, 2);
      expect(yield* chat.isHeardOf(threadId).pipe(stays((is) => !is))).toBe(false);
    }),
  );

  it.effect("is told to the agent with no more rights than the turn had, also of who wrote nowhere there", () =>
    Effect.gen(function* () {
      const { chat, dock, threadId } = yield* together();
      yield* chat.automates(threadId, "Anna's thread is done", "Anna");
      yield* chat.answers(threadId, reply(dock.name, "It is done"));
      yield* chat.heardBy("was not sent");
      expect(yield* chat.askedBy(threadId)).toEqual(["Anna"]);
    }),
  );

  it.effect("is told to the agent where the chat takes nothing of it, at once or once it is there again", () =>
    Effect.gen(function* () {
      const { quay, chat, pier, threadId } = yield* together();
      yield* quay.says(pier.place, "What is new?");
      yield* chat.heardBy("What is new?");
      yield* quay.away(true);
      yield* chat.answers(threadId, reply(pier.name, "Much"));
      yield* lastShown(chat, threadId, "waiting");
      yield* quay.closes;
      yield* quay.away(false);
      yield* notes(chat, threadId);
      yield* chat.answers(threadId, reply(pier.name, "Very much"));
      yield* isHeardOf(chat, threadId);
      const yard = yield* begin(chat, quay, "Yard", "Who is there?");
      yield* chat.answers(threadId, reply(yard.name, "Nobody"));
      const all = yield* notes(chat, threadId, 2);
      expect(all).toEqual([
        expect.stringContaining(`"${pier.name}" did not take it`),
        expect.stringContaining(`"${yard.name}" did not take it`),
      ]);
    }),
  );

  it.effect("is told to the agent once a chat was away for two days", () =>
    Effect.gen(function* () {
      const { quay, chat, pier, threadId } = yield* together();
      yield* quay.says(pier.place, "What is new?");
      yield* chat.heardBy("What is new?");
      yield* quay.away(true);
      yield* chat.answers(threadId, reply(pier.name, "Much"));
      yield* lastShown(chat, threadId, "waiting");
      yield* chat.stop;
      yield* TestClock.adjust("49 hours");
      yield* chat.start();
      expect(yield* notes(chat, threadId)).toEqual([
        expect.stringContaining(`"${pier.name}" took nothing for two days`),
      ]);
    }),
  );
});

/** With the message that each of them replies to. */
const answersIn = (quay: Quay, place: ChatThread.ChatThread) =>
  Effect.map(saidIn(quay, place), (all) => all.map(({ text, replyTo }) => ({ text, on: replyTo?.messageId })));

it.effect("does not take a message for stopped whose turn begins just as the chat looks whether the agent rests", () =>
  Effect.gen(function* () {
    const { quay, chat, pier, dock, threadId } = yield* together();
    yield* quay.says(pier.place, "What is new?");
    yield* chat.heardBy("What is new?");
    yield* quay.says(dock.place, "And here?", { by: ANNA });
    // Until the chat has seen that somebody waits there.
    yield* TestClock.adjust("25 seconds");
    yield* chat.beginsLate(threadId);
    yield* chat.answers(threadId, reply(pier.name, "Much"));
    yield* chat.heardBy("And here?");
    yield* chat.answers(threadId, reply(dock.name, "Little"));
    yield* doneWith(chat, dock.place);
    expect(yield* textsIn(quay, dock.place)).toEqual(["Nobody at Dock", "Little"]);
  }),
);

describe("which message it answers", () => {
  it.effect("shows that only once somebody else has written in the group since", () =>
    Effect.gen(function* () {
      const { quay, chat, direct } = yield* linked({ hasReplies: true });
      const pier = yield* begin(chat, quay, "Pier", "When does the tide turn?");
      yield* chat.answers(pier.threadId, reply(pier.name, "At six"));
      yield* said(chat, quay, pier.place, 1);
      const asked = idOf(yield* quay.says(pier.place, "And tomorrow?"));
      yield* chat.heardBy("And tomorrow?");
      yield* quay.writes(pier.place, "Who is at the crane?", ANNA);
      yield* chat.answers(pier.threadId, reply(pier.name, "At seven"));
      yield* said(chat, quay, pier.place, 2);
      yield* quay.says(direct, "And here?");
      const inbox = yield* chat.heardBy("And here?");
      yield* chat.answers(inbox, reply("direct", "Also at six"));
      yield* said(chat, quay, direct, 2);
      expect(yield* answersIn(quay, pier.place)).toEqual([
        { text: "At six", on: undefined },
        { text: "At seven", on: asked },
      ]);
      expect((yield* answersIn(quay, direct)).at(-1)).toEqual({ text: "Also at six", on: undefined });
    }),
  );

  it.effect("answers the one that the agent names, also one that it was only told of, and says so in the app", () =>
    Effect.gen(function* () {
      const { quay, chat } = yield* linked({ hasReplies: true });
      const channel = yield* quay.channelNamed("Pier");
      const opener = idOf(yield* quay.writes(channel, "The crane is stuck", ANNA));
      const place = yield* quay.startThread(channel, opener);
      yield* quay.says(place, "What do you think?", { mentionsSelf: true });
      const threadId = yield* chat.heardBy("What do you think?");
      const { name } = yield* chat.tieAt(QUAY, place);
      const on = yield* numberOf(chat, threadId, "The crane is stuck");
      yield* chat.answers(threadId, reply(name, "Turn it off", { on }));
      yield* said(chat, quay, place, 1);
      expect(yield* answersIn(quay, place)).toEqual([{ text: "Turn it off", on: opener }]);
      expect(yield* chat.store.replies.shown(threadId)).toMatchObject([
        { state: "sent", on: { by: "Anna", messageId: opener } },
      ]);
    }),
  );
});

describe("that it gets there once", () => {
  const LONG = `The tide. ${"It comes in and goes out again. ".repeat(60)}`.trim();

  it.effect("grows as it is written, and is taken back where the agent begins anew", () =>
    Effect.gen(function* () {
      const { quay, chat } = yield* linked();
      const pier = yield* begin(chat, quay, "Pier", "Tell me of the tide");
      yield* chat.writes(pier.threadId, reply(pier.name, LONG).slice(0, 700));
      const half = yield* textsIn(quay, pier.place).pipe(
        passing("1 second"),
        waitUntil("the beginning of an answer", (all) => all.length > 0),
      );
      yield* chat.writes(pier.threadId, reply(pier.name, "Something else, and in other words").slice(0, 30));
      yield* chat.answers(pier.threadId, reply(pier.name, "Something else, and in other words"));
      yield* said(chat, quay, pier.place, 1);
      expect(LONG.startsWith(half.join("").slice(0, 40))).toBe(true);
      expect(yield* textsIn(quay, pier.place)).toEqual(["Something else, and in other words"]);
    }),
  );

  it.effect("tells it again once the chat takes it, in the order in which it was said", () =>
    Effect.gen(function* () {
      const { quay, chat, pier, dock, threadId } = yield* together();
      yield* quay.says(pier.place, "What is new?");
      yield* chat.heardBy("What is new?");
      yield* quay.away(true);
      yield* chat.says(threadId, `${reply(pier.name, "One")} ${reply(dock.name, "Beside")}`);
      yield* chat.answers(threadId, reply(pier.name, "Two"));
      yield* lastShown(chat, threadId, "waiting");
      const meanwhile = yield* textsIn(quay, pier.place);
      yield* quay.away(false);
      yield* said(chat, quay, pier.place, 3);
      expect(meanwhile).toEqual(["It is"]);
      expect(yield* textsIn(quay, pier.place)).toEqual(["It is", "One", "Two"]);
      expect(yield* textsIn(quay, dock.place)).toEqual(["Nobody at Dock", "Beside"]);
    }),
  );

  it.effect("keeps the order of two in one message, also where the chat is back between them", () =>
    Effect.gen(function* () {
      const { quay, chat, pier, threadId } = yield* together();
      yield* quay.says(pier.place, "What is new?");
      yield* chat.heardBy("What is new?");
      yield* quay.away(true);
      yield* chat.writes(threadId, reply(pier.name, "One"));
      // The chat has refused the first one by then, and no server has looked around yet.
      yield* Effect.repeat(TestClock.adjust("1 second"), { times: 5 });
      yield* quay.away(false);
      yield* chat.answers(threadId, `${reply(pier.name, "One")} ${reply(pier.name, "Two")}`);
      yield* said(chat, quay, pier.place, 3);
      expect(yield* textsIn(quay, pier.place)).toEqual(["It is", "One", "Two"]);
    }),
  );

  it.effect("is told by one server where there are two", () =>
    Effect.gen(function* () {
      const { quay, chat } = yield* linked();
      yield* chat.startAnother;
      const pier = yield* begin(chat, quay, "Pier", "Who is there?");
      yield* chat.says(pier.threadId, reply(pier.name, "We are"));
      yield* chat.answers(pier.threadId, reply(pier.name, "Both of us"));
      yield* doneWith(chat, pier.place);
      expect(yield* textsIn(quay, pier.place)).toEqual(["We are", "Both of us"]);
      expect((yield* quay.cameIn(pier.place)).filter(({ _tag }) => _tag === "Message")).toHaveLength(2);
      expect(yield* chat.titles).toEqual(["Who is there?"]);
    }),
  );

  it.effect.each([
    { how: "well", end: (chat: ChatHost) => chat.stop },
    { how: "in the middle", end: (chat: ChatHost) => chat.kill },
  ])("has an answer there once though the server ended $how while it was written", ({ end }) =>
    Effect.gen(function* () {
      const { quay, chat } = yield* linked();
      const pier = yield* begin(chat, quay, "Pier", "Tell me of the tide");
      yield* chat.writes(pier.threadId, reply(pier.name, LONG).slice(0, 700));
      yield* textsIn(quay, pier.place).pipe(
        passing("1 second"),
        waitUntil("the beginning of an answer", (all) => all.length > 0),
      );
      yield* end(chat);
      yield* chat.answers(pier.threadId, reply(pier.name, LONG));
      yield* chat.start();
      yield* doneWith(chat, pier.place);
      expect(yield* textsIn(quay, pier.place)).toEqual([LONG]);
    }),
  );

  it.effect("takes back what landed as its server died, though nobody had written that down", () =>
    Effect.gen(function* () {
      const { quay, chat } = yield* linked();
      const pier = yield* begin(chat, quay, "Pier", "Is it open?");
      yield* quay.leavesAfter("It is open", { answers: false });
      yield* chat.answers(pier.threadId, reply(pier.name, "It is open"));
      yield* textsIn(quay, pier.place).pipe(
        passing("1 second"),
        waitUntil("the answer that nobody knows of", (all) => all.length > 0),
      );
      yield* chat.kill;
      yield* quay.away(false);
      yield* chat.start();
      yield* doneWith(chat, pier.place);
      const ids = (yield* saidIn(quay, pier.place)).map(({ id }) => id);
      const isKnown = yield* chat.store.written.among(QUAY, ChatThread.toString(pier.place), ids);
      expect(yield* textsIn(quay, pier.place)).toEqual(["It is open"]);
      expect([...isKnown]).toEqual(ids);
    }),
  );

  it.effect("says also what waits for a place that goes to another thread by now", () =>
    Effect.gen(function* () {
      const { quay, chat, pier, threadId } = yield* together();
      const other = yield* begin(chat, quay, "Mast", "The mast is bent");
      yield* quay.away(true);
      yield* chat.inApp(threadId, "Tell the pier");
      yield* chat.answers(threadId, reply(pier.name, "Words that wait"));
      yield* lastShown(chat, threadId, "waiting");
      const { id } = yield* chat.tieAt(QUAY, pier.place);
      yield* chat.store.ties.move(id, { threadId: other.threadId, name: "pier" }).pipe(Effect.orDie);
      yield* quay.away(false);
      yield* lastShown(chat, threadId, "sent");
      expect(yield* textsIn(quay, pier.place)).toEqual(["It is", "Words that wait"]);
    }),
  );

  it.effect("answers what was written while no server heard it, once", () =>
    Effect.gen(function* () {
      const { quay, chat, pier, threadId } = yield* together();
      yield* chat.stop;
      yield* quay.writes(pier.place, "In the night");
      yield* chat.start();
      yield* chat.heardBy("In the night");
      yield* chat.answers(threadId, reply(pier.name, "Good night"));
      yield* said(chat, quay, pier.place, 2);
      yield* quay.reconnect;
      yield* quay.says(pier.place, "In the morning");
      yield* chat.heardBy("In the morning");
      yield* chat.answers(threadId, reply(pier.name, "Good morning"));
      yield* said(chat, quay, pier.place, 3);
      const told = (yield* chat.toldTo(threadId)).filter(({ text }) => text === "In the night");
      expect(yield* textsIn(quay, pier.place)).toEqual(["It is", "Good night", "Good morning"]);
      expect(told).toHaveLength(1);
    }),
  );

  it.effect("says nothing while its connection is turned off, and all of it once it is on", () =>
    Effect.gen(function* () {
      const { quay, chat, pier, threadId } = yield* together();
      yield* chat.turnOff(QUAY, true);
      yield* quay.isHeard.pipe(waitUntil("the chat to be heard no more", (is) => !is));
      const listed = (yield* Effect.flatMap(chat.chats, ({ known }) => known)).map(({ id }) => id);
      yield* chat.inApp(threadId, "Tell the pier");
      yield* chat.answers(threadId, reply(pier.name, "Said while it was off"));
      yield* lastShown(chat, threadId, "waiting");
      yield* quay.writes(pier.place, "Written while it was off");
      const meanwhile = yield* textsIn(quay, pier.place);
      yield* chat.turnOff(QUAY, false);
      yield* chat.heardBy("Written while it was off");
      yield* chat.answers(threadId, reply(pier.name, "And now"));
      yield* said(chat, quay, pier.place, 3);
      expect(listed).toEqual([QUAY]);
      expect(meanwhile).toEqual(["It is"]);
      expect(yield* textsIn(quay, pier.place)).toEqual(["It is", "Said while it was off", "And now"]);
    }),
  );
});

describe("what is passed on from another service", () => {
  const MOLE = ConnectionId.make("mole:harbour");
  /** A thread with a place in each of two services of one zone, and the number of a message in the second one. */
  const across = Effect.fnUntraced(function* () {
    const mole = yield* makeQuay({ platform: "mole" });
    const { quay, chat } = yield* linked({}, { quay: mole });
    yield* chat.link(mole, MOLE);
    const slip = yield* begin(chat, mole, "Slip", "The slip is free");
    yield* chat.answers(slip.threadId, reply(slip.name, "Good"));
    yield* said(chat, mole, slip.place, 1);
    const pier = yield* also(chat, quay, slip.threadId, "Pier");
    const number = yield* numberOf(chat, slip.threadId, "The slip is free");
    return { quay, mole, chat, threadId: slip.threadId, pier, number };
  });

  it.effect("holds nothing back for a message that its service cannot give any more", () =>
    Effect.gen(function* () {
      const { quay, chat, threadId, pier, number } = yield* across();
      yield* chat.stop;
      yield* chat.start([{ quay }]);
      yield* quay.says(pier.place, "Pass it on");
      yield* chat.heardBy("Pass it on");
      yield* chat.answers(threadId, `${forward(pier.name, number)} ${reply(pier.name, "It was free at noon")}`);
      yield* said(chat, quay, pier.place, 2);
      expect(yield* textsIn(quay, pier.place)).toEqual(["Nobody at Pier", "It was free at noon"]);
      expect((yield* chat.store.replies.shown(threadId)).slice(-2)).toMatchObject([
        { state: "failed", reason: "It could not be read where it stands." },
        { state: "sent" },
      ]);
    }),
  );

  it.effect("does not go there any more where its zone is another one by the time that it could", () =>
    Effect.gen(function* () {
      const { quay, mole, chat, threadId, pier, number } = yield* across();
      yield* quay.away(true);
      yield* chat.inApp(threadId, "Pass it on");
      yield* chat.answers(threadId, forward(pier.name, number));
      yield* lastShown(chat, threadId, "waiting");
      yield* chat.stop;
      yield* quay.away(false);
      yield* chat.start([{ quay }, { quay: mole, zoneId: ELSEWHERE }]);
      yield* lastShown(chat, threadId, "failed");
      expect(yield* textsIn(quay, pier.place)).toEqual(["Nobody at Pier"]);
    }),
  );

  it.effect("goes there also where the service of the message is up later than that of its place", () =>
    Effect.gen(function* () {
      const { quay, mole, chat, threadId, pier, number } = yield* across();
      yield* quay.away(true);
      yield* chat.inApp(threadId, "Pass it on");
      yield* chat.answers(threadId, forward(pier.name, number));
      yield* lastShown(chat, threadId, "waiting");
      yield* chat.stop;
      yield* quay.away(false);
      yield* chat.start([{ quay }]);
      yield* TestClock.adjust("3 seconds");
      yield* chat.connect({ quay: mole });
      yield* said(chat, quay, pier.place, 2);
      expect((yield* textsIn(quay, pier.place)).at(-1)).toMatch(/in #Slip in Quay.*\n\n> The slip is free$/);
      expect((yield* lastShown(chat, threadId, "sent"))?.forwarded).toMatchObject([{ by: null }]);
    }),
  );
});
