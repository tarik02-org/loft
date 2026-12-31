import type { ThreadId } from "@loft/domain/Thread";
import { describe, expect, it } from "@effect/vitest";
import * as ChatThread from "effect/chat/ChatThread";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";

import type { Fields, Rule } from "../src/rules.ts";
import { ANNA, GUEST, ME, QUAY, ROBIN } from "../src/testing/quay.ts";
import type { Quay } from "../src/testing/quay.ts";
import { idOf, reply } from "./chatHost.ts";
import type { ChatHost } from "./chatHost.ts";
import { linked, said, textsIn } from "./chatSteps.ts";

// A place that is one conversation stays in one thread: once that is put aside, whoever writes, and by another ID.

const SILENT = '<reply to="nobody"/>';
const setRule = (chat: ChatHost, about: Rule["about"], says: Rule["says"]) =>
  Effect.orDie(chat.store.rules.set(QUAY, { about, says }));
const placeOf = (thread: ChatThread.ChatThread) =>
  ({ _tag: "Place", place: ChatThread.toString(thread) }) as const satisfies Rule["about"];
const listening = Effect.fnUntraced(function* (says: Rule["says"] = {}) {
  const { quay, chat, direct } = yield* linked({ hasGroups: true });
  const group = yield* quay.channel;
  yield* quay.joins(group, "Family");
  yield* setRule(chat, placeOf(group), { listensTo: "everybody", ...says });
  return { quay, chat, direct, group };
});
/** Somebody mentions the bot, and its agent answers. */
const asks = Effect.fnUntraced(function* (
  { quay, chat }: { readonly quay: Quay; readonly chat: ChatHost },
  place: ChatThread.ChatThread,
  words: string,
  by = ANNA,
) {
  const event = yield* quay.says(place, words, { by, mentionsSelf: true });
  const threadId = yield* chat.heardBy(words);
  yield* chat.answers(threadId, SILENT);
  return { event, threadId };
});
const textsTo = (chat: ChatHost, id: ThreadId) =>
  Effect.map(chat.toldTo(id), (all) => all.map(({ text }) => text).filter((text) => text !== ""));

describe("a place that is one conversation, once its thread was put aside", () => {
  it.effect("goes on in it, also below a message there, and with a name of its own that stays", () =>
    Effect.gen(function* () {
      const here = yield* listening();
      const { quay, chat, group } = here;
      const { threadId, event } = yield* asks(here, group, "Remember the milk");
      const { name } = yield* chat.tieAt(QUAY, group);
      yield* chat.close(threadId);
      const again = yield* asks(here, group, "What was it?", ME);
      yield* chat.close(threadId);
      const chain = yield* asks(here, yield* quay.startThread(group, idOf(event)), "And bread");
      expect([again.threadId, chain.threadId]).toEqual([threadId, threadId]);
      expect((yield* chat.tieAt(QUAY, group)).name).toBe(name);
      expect(yield* chat.titles).toHaveLength(1);
    }),
  );

  it.effect("has its batches go on in it", () =>
    Effect.gen(function* () {
      const { quay, chat, group } = yield* listening({ hears: { _tag: "Bundled", minutes: 60 } });
      yield* quay.says(group, "The tide is late", { by: ANNA });
      yield* TestClock.adjust("61 minutes");
      const id = yield* chat.heardBy("This is what people said");
      yield* chat.answers(id, SILENT);
      yield* chat.close(id);
      yield* quay.says(group, "The crane is stuck", { by: GUEST });
      yield* TestClock.adjust("61 minutes");
      expect(yield* chat.heardBy("This is what people said")).toBe(id);
      yield* chat.answers(id, SILENT);
      yield* chat.close(id);
      // It takes along what waits, as before.
      yield* quay.says(group, "It is free", { by: GUEST });
      yield* quay.says(group, "Is it?", { mentionsSelf: true });
      expect(yield* chat.heardBy("Is it?")).toBe(id);
      expect((yield* chat.toldTo(id)).at(-1)?.before?.map(({ text }) => text)).toEqual(["It is free"]);
    }),
  );

  it.effect.each(["you", "somebody else"] as const)("goes on in it in the bot's own chat with %s", (who) =>
    Effect.gen(function* () {
      const { quay, chat, direct } = yield* linked();
      const [by, place] = who === "you" ? [ME, direct] : [ANNA, yield* quay.direct(ANNA)];
      yield* quay.says(place, "First", { by });
      const id = yield* chat.heardBy("First");
      yield* chat.answers(id, SILENT);
      yield* chat.close(id);
      yield* quay.says(place, "Second", { by });
      expect(yield* chat.heardBy("Second")).toBe(id);
    }),
  );

  it.effect("goes on in it below messages too, where the service keeps threads apart", () =>
    Effect.gen(function* () {
      const { quay, chat } = yield* linked();
      const channel = yield* quay.channelNamed("Pier");
      yield* setRule(chat, placeOf(channel), { goesTo: "placeThread" });
      const first = yield* asks({ quay, chat }, channel, "Mind the tide");
      const below = yield* quay.startThread(channel, idOf(first.event));
      const second = yield* asks({ quay, chat }, below, "And the wind");
      yield* chat.close(first.threadId);
      const third = yield* asks({ quay, chat }, below, "And the fog");
      const other = yield* quay.startThread(channel, idOf(yield* quay.writes(channel, "The crane is stuck", ANNA)));
      const fourth = yield* asks({ quay, chat }, other, "Can you mend it?");
      expect([second, third, fourth].map(({ threadId }) => threadId)).toEqual(Array(3).fill(first.threadId));
    }),
  );

  it.effect("has one thread also where the first word to the bot stands below a message", () =>
    Effect.gen(function* () {
      const { quay, chat } = yield* linked();
      const channel = yield* quay.channelNamed("Pier");
      yield* setRule(chat, placeOf(channel), { goesTo: "placeThread" });
      const root = idOf(yield* quay.writes(channel, "The crane is stuck", ANNA));
      const first = yield* asks({ quay, chat }, yield* quay.startThread(channel, root), "Can you mend it?");
      const second = yield* asks({ quay, chat }, channel, "Mind the tide");
      expect(second.threadId).toBe(first.threadId);
    }),
  );

  it.effect("begins another one where the person wants one for each mention", () =>
    Effect.gen(function* () {
      const here = yield* listening({ goesTo: "newThread" });
      const first = yield* asks(here, here.group, "One matter");
      yield* here.chat.close(first.threadId);
      const second = yield* asks(here, here.group, "Another matter");
      expect(second.threadId).not.toBe(first.threadId);
    }),
  );
});

const rulesOf = (goesTo: Fields["goesTo"]): ReadonlyArray<Rule> => [
  { about: { _tag: "Person", userId: ANNA }, says: { goesTo } },
  { about: { _tag: "Kind", kind: "owner" }, says: { goesTo } },
  { about: { _tag: "Kind", kind: "member" }, says: { goesTo } },
];
describe("a rule for whoever writes", () => {
  it.effect.each(["newThread", "placeThread"] as const)("splits no group that has a chosen thread (%s)", (goesTo) =>
    Effect.gen(function* () {
      const here = yield* listening();
      const { chat, group } = here;
      const threadId = yield* chat.threadIn(yield* chat.project("Pier"));
      yield* setRule(chat, placeOf(group), { listensTo: "everybody", goesTo: { _tag: "Thread", threadId } });
      for (const { about, says } of rulesOf(goesTo)) {
        yield* setRule(chat, about, says);
      }
      const all = yield* Effect.forEach([ANNA, ME, ROBIN], (by) => asks(here, group, `By ${by}`, by));
      expect(all.map((one) => one.threadId)).toEqual([threadId, threadId, threadId]);
    }),
  );

  it.effect("splits no group that is one conversation", () =>
    Effect.gen(function* () {
      const here = yield* listening();
      for (const { about, says } of rulesOf("newThread")) {
        yield* setRule(here.chat, about, says);
      }
      yield* asks(here, here.group, "By Anna");
      yield* asks(here, here.group, "By the owner", ME);
      expect(yield* here.chat.titles).toHaveLength(1);
    }),
  );
});

describe("a group that has another ID", () => {
  it.effect("goes on in its thread, with its rules and its name", () =>
    Effect.gen(function* () {
      const here = yield* listening({ may: "read" });
      const { quay, chat, group } = here;
      const { threadId } = yield* asks(here, group, "Remember the milk");
      const { name } = yield* chat.tieAt(QUAY, group);
      const now = yield* quay.channel;
      yield* quay.movesTo(group, now);
      yield* quay.movesTo(group, now);
      const again = yield* asks(here, now, "What was it?");
      yield* TestClock.adjust("2 minutes");
      const { groups } = yield* chat.chats;
      expect(again.threadId).toBe(threadId);
      expect((yield* chat.tieAt(QUAY, now)).name).toBe(name);
      expect(yield* Effect.orDie(chat.store.ties.at(QUAY, ChatThread.toString(group)))).toBeUndefined();
      expect(yield* Effect.orDie(chat.store.rules.of(QUAY))).toEqual([
        { about: placeOf(now), says: { listensTo: "everybody", may: "read" } },
      ]);
      expect(yield* groups.unanswered(QUAY)).toEqual([]);
      expect(yield* Effect.orDie(chat.store.groups.of(QUAY))).toMatchObject([{ place: placeOf(now).place }]);
      expect(yield* chat.titles).toHaveLength(1);
    }),
  );

  it.effect("goes on in the older thread where it has begun another one by the new ID, which is not touched", () =>
    Effect.gen(function* () {
      const here = yield* listening({ hears: "everything", writesFirst: null });
      const { quay, chat, group } = here;
      const older = yield* asks(here, group, "Remember the milk");
      // As before this version: nobody said that they are the same.
      const now = yield* quay.channel;
      yield* quay.leaves(group);
      yield* quay.joins(now, "Family");
      yield* setRule(chat, placeOf(now), { listensTo: "me" });
      const newer = yield* asks(here, now, "Who am I?", ME);
      const before = yield* textsTo(chat, newer.threadId);
      yield* quay.movesTo(group, now);
      yield* asks(here, now, "What was it?", ME);
      const [last] = (yield* textsTo(chat, older.threadId)).slice(-1);
      // What it had can still be answered there.
      const below = yield* quay.startThread(now, idOf(newer.event));
      const later = yield* asks(here, below, "And who are you?", ME);
      expect(newer.threadId).not.toBe(older.threadId);
      expect(last).toBe("What was it?");
      expect(before).toEqual(["Who am I?"]);
      expect(later.threadId).toBe(newer.threadId);
      expect(yield* chat.titles).toHaveLength(2);
      expect(yield* Effect.orDie(chat.store.rules.of(QUAY))).toEqual([
        { about: placeOf(now), says: expect.objectContaining({ listensTo: "me", writesFirst: null }) },
      ]);
    }),
  );

  it.effect("stays in the older thread where the person has handed it on there by themselves", () =>
    Effect.gen(function* () {
      const here = yield* listening();
      const { quay, chat, group } = here;
      const older = yield* asks(here, group, "Remember the milk");
      const now = yield* quay.channel;
      yield* quay.joins(now, "Family");
      yield* setRule(chat, placeOf(now), { listensTo: "everybody" });
      yield* asks(here, now, "Who am I?");
      const { id } = yield* chat.tieAt(QUAY, now);
      yield* Effect.orDie(chat.store.ties.move(id, { threadId: older.threadId, name: "family-2" }));
      yield* quay.movesTo(group, now);
      yield* quay.movesTo(group, now);
      const again = yield* asks(here, now, "What was it?");
      const ties = yield* Effect.orDie(chat.store.ties.ofThread(older.threadId));
      expect(again.threadId).toBe(older.threadId);
      expect(new Set(ties.map(({ place }) => place)).size).toBe(ties.length);
      expect(yield* textsTo(chat, older.threadId)).toEqual(["Remember the milk", "What was it?"]);
      expect(yield* chat.titles).toHaveLength(2);
    }),
  );

  it.effect("keeps what waits for its time, and what waits for an answer", () =>
    Effect.gen(function* () {
      const { quay, chat, group } = yield* listening({ hears: { _tag: "Bundled", minutes: 60 } });
      yield* quay.says(group, "Remember the milk", { by: ANNA, mentionsSelf: true });
      const threadId = yield* chat.heardBy("Remember the milk");
      const { name } = yield* chat.tieAt(QUAY, group);
      yield* quay.says(group, "The tide is late", { by: ANNA });
      const now = yield* quay.channel;
      yield* quay.movesTo(group, now);
      yield* chat.answers(threadId, reply(name, "I will"));
      yield* said(chat, quay, now, 1);
      yield* quay.says(now, "The crane is stuck", { by: GUEST });
      yield* TestClock.adjust("61 minutes");
      const again = yield* chat.heardBy("This is what people said");
      expect(yield* textsIn(quay, now)).toEqual(["I will"]);
      expect(yield* textsIn(quay, group)).toEqual([]);
      expect(again).toBe(threadId);
    }),
  );
});
