import { PluginActionKind } from "@loft/domain/Access";
import { credentialRefOf } from "@loft/domain/Credential";
import type { Ask, RequestId } from "@loft/domain/Request";
import { ThreadId } from "@loft/domain/Thread";
import { passing, waitForSome, waitUntil } from "@loft/domain/testing/waiting";
import { describe, expect, it } from "@effect/vitest";
import type * as ChatThread from "effect/chat/ChatThread";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";

import { ANNA, ME, QUAY } from "../src/testing/quay.ts";
import type { Quay } from "../src/testing/quay.ts";
import { reply } from "./chatHost.ts";
import type { ChatHost } from "./chatHost.ts";
import { begin, belowLast, linked, together } from "./chatSteps.ts";

// What waits for the person comes to them in the chat, and only they answer it there.

const approval = (target: string): Ask => ({
  _tag: "Approval",
  action: { kind: PluginActionKind.make("kettle.boil"), target, detail: "" },
  asked: {
    by: [{ kind: "basics", name: "Basics" }],
    lines: [{ _tag: "Own", what: "credentials.use" }],
    steps: [[{ _tag: "Credential", ref: credentialRefOf("shop") }]],
  },
});
/** The same where only the level of another thread asks. */
const lowered = (target: string, threadId: ThreadId): Ask => {
  const ask = approval(target);
  return ask._tag !== "Approval" || ask.asked === undefined
    ? ask
    : { ...ask, asked: { ...ask.asked, because: [{ threadId, level: "Standard" }] } };
};
/** The message with the buttons for it, once it is posted. */
const messageFor = Effect.fnUntraced(function* (
  chat: ChatHost,
  quay: Quay,
  place: ChatThread.ChatThread,
  id: RequestId,
) {
  const asked = yield* chat.store.asks.get(id, QUAY).pipe(
    Effect.orDie,
    passing("1 second"),
    waitUntil("the message with the question", (one) => one !== undefined && one.messageId !== null),
  );
  const found = (yield* quay.read(place)).find((one) => one.id === asked?.messageId);
  return yield* Effect.orDie(Effect.fromNullishOr(found));
});
const answered = (chat: ChatHost, id: RequestId) =>
  chat.answerTo(id).pipe(
    passing("1 second"),
    waitForSome("an answer"),
    waitUntil("the answer", (answer) => answer !== null),
  );
const setRule = (chat: ChatHost, says: Parameters<ChatHost["store"]["rules"]["set"]>[1]["says"]) =>
  chat.store.rules.set(QUAY, { about: { _tag: "Everywhere" }, says }).pipe(Effect.orDie);
const hasButton = (quay: Quay, messageId: string, id: string) =>
  quay.press(messageId, id, ANNA).pipe(
    Effect.as(true),
    Effect.orElseSucceed(() => false),
  );

describe("what is asked in a chat", () => {
  it.effect("brings words that answer it to the thread that asks, and takes a press as before", () =>
    Effect.gen(function* () {
      const { quay, chat, direct } = yield* linked();
      const pier = yield* begin(chat, quay, "Pier", "Make tea");
      const id = yield* chat.asks(pier.threadId, approval("the kettle"));
      const asked = yield* messageFor(chat, quay, direct, id);
      yield* quay.says(yield* belowLast(chat, quay, direct), "Which kettle?");
      const heard = yield* chat.heardBy("Which kettle?");
      yield* quay.press(asked.id, "chat-answer-0", ME);
      expect(heard).toBe(pier.threadId);
      expect(yield* answered(chat, id)).toEqual({ _tag: "Approved" });
    }),
  );

  it.effect("comes to the direct chat, counts by the owner's press alone, and says how it ended", () =>
    Effect.gen(function* () {
      const { quay, chat, direct } = yield* linked();
      const pier = yield* begin(chat, quay, "Pier", "Make tea");
      const id = yield* chat.asks(pier.threadId, approval("the kettle"));
      const asked = yield* messageFor(chat, quay, direct, id);
      yield* quay.press(asked.id, "chat-answer-0", ANNA);
      const afterAnna = yield* chat.answerTo(id);
      yield* quay.press(asked.id, "chat-answer-0", ME);
      const answer = yield* answered(chat, id);
      const end = yield* Effect.map(quay.read(direct), (all) => all.find((one) => one.id === asked.id)?.text).pipe(
        passing("1 second"),
        waitUntil("the message to say so", (text) => text?.includes("Allowed.") === true),
      );
      expect(asked.text).toContain("the kettle");
      expect(afterAnna).toBeNull();
      expect(answer).toEqual({ _tag: "Approved" });
      expect(end).toContain("the kettle");
      expect((yield* quay.read(pier.place)).some(({ text }) => text.includes("the kettle"))).toBe(false);
    }),
  );

  it.effect("says there that its agent has gone on, and can still be answered", () =>
    Effect.gen(function* () {
      const { quay, chat, direct } = yield* linked();
      const pier = yield* begin(chat, quay, "Pier", "Make tea");
      const id = yield* chat.asks(pier.threadId, approval("the kettle"));
      const asked = yield* messageFor(chat, quay, direct, id);
      const textNow = Effect.map(quay.read(direct), (all) => all.find((one) => one.id === asked.id)?.text ?? "");
      // The service is not there as it is to be told.
      yield* quay.away(true);
      yield* chat.isLeft(id);
      yield* quay.missedEdits.pipe(
        passing("1 second"),
        waitUntil("it to be tried", (count) => count > 0),
      );
      yield* quay.away(false);
      const left = yield* textNow.pipe(
        passing("1 second"),
        waitUntil("the message to say so", (text) => text.includes("has continued without an answer")),
      );
      yield* quay.press(asked.id, "chat-answer-0", ME);
      const end = yield* textNow.pipe(
        passing("1 second"),
        waitUntil("the message to say how it ended", (text) => text.includes("Allowed.")),
      );
      expect(asked.text).not.toContain("continued");
      expect(left).toContain("the kettle");
      expect(yield* answered(chat, id)).toEqual({ _tag: "Approved" });
      expect(end).not.toContain("continued");
    }),
  );

  it.effect("names the thread whose level has it asked only where the person reads alone, also once it is over", () =>
    Effect.gen(function* () {
      const { quay, chat, direct } = yield* linked();
      const pier = yield* begin(chat, quay, "Pier", "Make tea");
      const title = "The vault";
      const vault = yield* chat.startFrom(pier.threadId, title);
      const askedFor = Effect.fnUntraced(function* (place: ChatThread.ChatThread, target: string, threadId: ThreadId) {
        const id = yield* chat.asks(pier.threadId, lowered(target, threadId));
        const { id: messageId, text } = yield* messageFor(chat, quay, place, id);
        yield* chat.answerInApp(id, { _tag: "Declined" });
        const end = yield* Effect.map(quay.read(place), (all) => all.find((one) => one.id === messageId)?.text).pipe(
          passing("1 second"),
          waitUntil("the message to say so", (now) => now?.includes("Declined.") === true),
        );
        return [text, end];
      });
      const named = `Asked because \`${title}\` has \`Standard\`.`;
      const unnamed = "Asked because another thread has `Standard`.";
      for (const text of yield* askedFor(direct, "one", vault)) {
        expect(text).toContain(named);
      }
      for (const text of yield* askedFor(direct, "two", ThreadId.make("gone"))) {
        expect(text).toContain(unnamed);
      }
      yield* setRule(chat, { approvals: "there" });
      for (const text of yield* askedFor(pier.place, "three", vault)) {
        expect(text).toContain(unnamed);
        expect(text).not.toContain(title);
      }
    }),
  );

  it.effect("ends there too where the person was first in the app, and a late press does nothing", () =>
    Effect.gen(function* () {
      const { quay, chat, direct } = yield* linked();
      const pier = yield* begin(chat, quay, "Pier", "Make tea");
      const id = yield* chat.asks(pier.threadId, approval("the kettle"));
      const asked = yield* messageFor(chat, quay, direct, id);
      yield* chat.answerInApp(id, { _tag: "Declined" });
      yield* Effect.map(quay.read(direct), (all) => all.find((one) => one.id === asked.id)?.text).pipe(
        passing("1 second"),
        waitUntil("the message to say so", (text) => text?.includes("Declined.") === true),
      );
      yield* hasButton(quay, asked.id, "chat-answer-0");
      expect(yield* chat.answerTo(id)).toEqual({ _tag: "Declined" });
    }),
  );

  it.effect("is only what the person began in a chat, and not what they have done in the app", () =>
    Effect.gen(function* () {
      const { quay, chat, direct, pier, threadId } = yield* together();
      yield* chat.inApp(threadId, "Make tea");
      const inApp = yield* chat.asks(threadId, approval("the app's kettle"));
      yield* chat.answerInApp(inApp, { _tag: "Declined" });
      yield* chat.ends(threadId);
      yield* quay.says(pier.place, "Make tea");
      yield* chat.heardBy("Make tea");
      yield* messageFor(chat, quay, direct, yield* chat.asks(threadId, approval("the chat's kettle")));
      expect((yield* quay.read(direct)).filter(({ text }) => text.includes("the app's kettle"))).toEqual([]);
    }),
  );

  it.effect("names the colleague whose work it is, and offers “Always” only for the owner's own, by a rule", () =>
    Effect.gen(function* () {
      const { quay, chat, direct } = yield* linked();
      const ALWAYS = "chat-answer-2";
      const pier = yield* begin(chat, quay, "Pier", "Make tea");
      const usual = yield* messageFor(chat, quay, direct, yield* chat.asks(pier.threadId, approval("one")));
      yield* setRule(chat, { always: "alsoThere" });
      const mine = yield* messageFor(chat, quay, direct, yield* chat.asks(pier.threadId, approval("two")));
      const dock = yield* begin(chat, quay, "Dock", "Make coffee", ANNA);
      const annas = yield* messageFor(chat, quay, direct, yield* chat.asks(dock.threadId, approval("three")));
      expect(yield* Effect.forEach([usual, mine, annas], ({ id }) => hasButton(quay, id, ALWAYS))).toEqual([
        false,
        true,
        false,
      ]);
      expect([usual.text, annas.text].map((text) => text.includes("works for `Anna`"))).toEqual([false, true]);
    }),
  );

  it.effect("is asked where the rules say, and in Loft alone where they say that", () =>
    Effect.gen(function* () {
      const { quay, chat, direct } = yield* linked();
      const pier = yield* begin(chat, quay, "Pier", "Make tea");
      yield* setRule(chat, { approvals: "loft" });
      const inLoft = yield* chat.asks(pier.threadId, approval("only in Loft"));
      // It would have been there by then.
      yield* Effect.repeat(TestClock.adjust("1 second"), { times: 5 });
      expect(yield* chat.store.asks.get(inLoft, QUAY)).toBeUndefined();
      yield* chat.answerInApp(inLoft, { _tag: "Declined" });
      yield* setRule(chat, { approvals: "there" });
      const there = yield* messageFor(chat, quay, pier.place, yield* chat.asks(pier.threadId, approval("there")));
      expect(there.text).toContain("there");
      expect((yield* quay.read(direct)).filter(({ text }) => text.includes("only in Loft"))).toEqual([]);
    }),
  );
});

describe("what another thread asks that the work has started", () => {
  it.effect("comes to the chat of that work, by its own name, and to none once the place was handed on", () =>
    Effect.gen(function* () {
      const { quay, chat, direct, pier, threadId } = yield* together();
      yield* quay.says(pier.place, "Light the lamp");
      yield* chat.heardBy("Light the lamp");
      const lamp = yield* chat.startFrom(threadId, "Lamp");
      const asked = yield* messageFor(chat, quay, direct, yield* chat.asks(lamp, approval("a match")));
      const shown = yield* Effect.flatMap(chat.chats, ({ asksOf }) => asksOf(lamp));
      const { id } = yield* chat.tieAt(QUAY, pier.place);
      // No more goes to the first one by a rule.
      yield* setRule(chat, {});
      const other = yield* begin(chat, quay, "Mast", "The mast is bent");
      yield* chat.store.ties.move(id, { threadId: other.threadId, name: "pier" }).pipe(Effect.orDie);
      const after = yield* Effect.flatMap(chat.chats, ({ asksOf }) => asksOf(lamp));
      expect(asked.text).toContain("`Lamp`");
      expect(shown).toEqual({ connectionId: QUAY, place: null, from: threadId });
      expect(after).toBeNull();
      expect(other.threadId).not.toBe(threadId);
    }),
  );
});

describe("a question as servers come and go", () => {
  it.effect("is asked once where the server is stopped just as it is on its way", () =>
    Effect.gen(function* () {
      const { quay, chat, direct } = yield* linked();
      const pier = yield* begin(chat, quay, "Pier", "Make tea");
      const isOnItsWay = yield* quay.slows("the kettle");
      const id = yield* chat.asks(pier.threadId, approval("the kettle"));
      yield* isOnItsWay.pipe(
        passing("1 millis"),
        waitUntil("it to be on its way", (is) => is),
      );
      yield* chat.stop;
      yield* chat.start();
      const from = yield* Clock.currentTimeMillis;
      const asked = yield* messageFor(chat, quay, direct, id);
      // Far less than the minute after which a server takes what another one has begun.
      expect((yield* Clock.currentTimeMillis) - from).toBeLessThan(20_000);
      yield* quay.press(asked.id, "chat-answer-0", ME);
      yield* answered(chat, id);
      expect((yield* quay.read(direct)).filter(({ text }) => text.includes("the kettle"))).toHaveLength(1);
    }),
  );

  it.effect("ends in the chat also where no server was there as it was answered", () =>
    Effect.gen(function* () {
      const { quay, chat, direct } = yield* linked();
      const pier = yield* begin(chat, quay, "Pier", "Make tea");
      const id = yield* chat.asks(pier.threadId, approval("the kettle"));
      const asked = yield* messageFor(chat, quay, direct, id);
      yield* chat.stop;
      yield* chat.answerInApp(id, { _tag: "Approved" });
      yield* chat.start();
      const end = yield* Effect.map(quay.read(direct), (all) => all.find((one) => one.id === asked.id)?.text).pipe(
        passing("1 second"),
        waitUntil("the message to say so", (text) => text?.includes("Allowed.") === true),
      );
      expect(end).toContain("the kettle");
      yield* chat.answers(pier.threadId, reply(pier.name, "Tea is ready"));
    }),
  );
});
