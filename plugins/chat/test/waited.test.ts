import { passing, waitForSome, waitUntil } from "@loft/domain/testing/waiting";
import type { ThreadId } from "@loft/domain/Thread";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Logger from "effect/Logger";
import * as TestClock from "effect/testing/TestClock";

import { ANNA, ME, ROBIN, QUAY } from "../src/testing/quay.ts";
import { react, reply } from "./chatHost.ts";
import type { ChatHost } from "./chatHost.ts";
import { begin, doneWith, linked, notesIn, numberOf, said, textsIn, together } from "./chatSteps.ts";

// Whoever has written to an agent waits: what they see of it meanwhile, and that it does not forget them.

describe("what is seen of an agent at work", () => {
  it.effect("is what it does, in few words, until it has answered, and again if it goes on after that", () =>
    Effect.gen(function* () {
      const { quay, chat } = yield* linked();
      const pier = yield* begin(chat, quay, "Pier", "Which gulls are there?");
      const shows = (step: string | undefined) =>
        quay.signIn(pier.place).pipe(
          passing("100 millis"),
          waitUntil(`a sign with ${step ?? "no step"}`, (now) => now !== undefined && now.step === step),
        );
      yield* shows(undefined);
      yield* chat.uses(pier.threadId, "bash");
      const running = yield* shows("running a command");
      yield* chat.says(pier.threadId, reply(pier.name, "I count"));
      yield* said(chat, quay, pier.place, 1);
      const answered = yield* quay.signIn(pier.place);
      yield* chat.uses(pier.threadId, "secret_tool");
      yield* shows("using a tool");
      yield* chat.answers(pier.threadId, reply(pier.name, "Nine"));
      yield* doneWith(chat, pier.place);
      // Others see it there too, and could not stop anything.
      expect(running?.canStop).toBe(false);
      expect(answered).toBeUndefined();
      expect(yield* quay.signIn(pier.place)).toBeUndefined();
      expect((yield* quay.cameIn(pier.place)).at(-1)).toEqual({ _tag: "Message", text: "Nine" });
      expect(yield* textsIn(quay, pier.place)).toEqual(["I count", "Nine"]);
    }),
  );

  it.effect("is the answer as it grows, where only the person sees it, and that is sent once", () =>
    Effect.gen(function* () {
      const { quay, chat, direct } = yield* linked();
      yield* quay.says(direct, "Draft me a letter");
      const id = yield* chat.heardBy("Draft me a letter");
      const { name } = yield* chat.tieAt(QUAY, direct);
      yield* chat.writes(id, reply(name, "Dear harbour, the tide is high").slice(0, -20));
      const draft = yield* quay.signIn(direct).pipe(
        passing("100 millis"),
        waitUntil("the draft", (now) => now?.answer !== undefined),
      );
      const early = yield* textsIn(quay, direct);
      yield* chat.answers(id, reply(name, "Dear harbour, the tide is high"));
      yield* doneWith(chat, direct);
      const all = yield* quay.cameIn(direct);
      expect(draft).toMatchObject({ answer: expect.stringMatching(/^Dear harb/), canStop: true });
      expect(early.at(-1)).not.toContain("Dear");
      expect(all.at(-1)).toEqual({ _tag: "Message", text: "Dear harbour, the tide is high" });
      expect(all.filter((one) => one._tag === "Message" && one.text.startsWith("Dear"))).toHaveLength(1);
      expect(yield* quay.signIn(direct)).toBeUndefined();
    }),
  );

  it.effect("ends as the owner stops the agent, and nobody else does", () =>
    Effect.gen(function* () {
      const { quay, chat } = yield* linked();
      const pier = yield* begin(chat, quay, "Pier", "Count the gulls");
      const stopBy = (userId: string) =>
        quay.deliver({ _tag: "StopRequested", thread: pier.place, id: userId, userId, messageIds: [], raw: null });
      yield* stopBy(ANNA);
      const isStillAtWork = yield* chat.isAtWork(pier.threadId);
      yield* stopBy(ME);
      yield* doneWith(chat, pier.place);
      expect(isStillAtWork).toBe(true);
      expect(yield* chat.isAtWork(pier.threadId)).toBe(false);
      expect(yield* textsIn(quay, pier.place)).toEqual(["Stopped."]);
      expect(yield* quay.signIn(pier.place)).toBeUndefined();
    }),
  );

  it.effect("ends with a word where the agent has failed", () =>
    Effect.gen(function* () {
      const { quay, chat } = yield* linked();
      const pier = yield* begin(chat, quay, "Pier", "Count the gulls");
      yield* chat.ends(pier.threadId, "failed");
      yield* doneWith(chat, pier.place);
      expect(yield* textsIn(quay, pier.place)).toEqual(["It failed."]);
    }),
  );
});

describe("a message that got no answer", () => {
  it.effect("is one that the agent is reminded of once, and nothing is sent by guess", () =>
    Effect.gen(function* () {
      const { quay, chat, pier, dock, threadId } = yield* together();
      yield* quay.says(pier.place, "Is anybody there?");
      yield* chat.heardBy("Is anybody there?");
      yield* chat.answers(threadId, "I say this in Loft alone");
      yield* chat.heardBy("has got no answer");
      yield* chat.answers(threadId, "And this too");
      const silences = yield* chat.store.replies.silences(threadId).pipe(
        Effect.orDie,
        passing("1 second"),
        waitUntil("the silence to be known", (all) => all.length > 0),
      );
      yield* doneWith(chat, pier.place);
      expect(silences).toHaveLength(1);
      expect(yield* notesIn(chat, threadId)).toEqual([
        expect.stringContaining(`nothing in your last turn was in a reply for "${pier.name}"`),
      ]);
      expect(yield* textsIn(quay, pier.place)).toEqual(["It is"]);
      expect(yield* textsIn(quay, dock.place)).toEqual(["Nobody at Dock"]);
      expect(yield* quay.signIn(pier.place)).toBeUndefined();
    }),
  );

  it.effect("is meant so where the agent says it to nobody", () =>
    Effect.gen(function* () {
      const { quay, chat, pier, threadId } = yield* together();
      yield* quay.says(pier.place, "Thank you");
      yield* chat.heardBy("Thank you");
      yield* chat.answers(threadId, '<reply to="nobody"/>');
      yield* doneWith(chat, pier.place);
      expect(yield* notesIn(chat, threadId)).toEqual([]);
      expect(yield* chat.store.replies.silences(threadId)).toEqual([]);
      expect(yield* textsIn(quay, pier.place)).toEqual(["It is"]);
    }),
  );

  it.effect("has the agent reminded for whom it was, and not for the owner where a colleague asked", () =>
    Effect.gen(function* () {
      const { quay, chat, pier, threadId } = yield* together();
      yield* quay.says(pier.place, "Is anybody there?", { by: ANNA });
      yield* chat.heardBy("Is anybody there?");
      yield* chat.answers(threadId, "I say this in Loft alone");
      yield* chat.heardBy("has got no answer");
      const by = yield* chat.askedBy(threadId).pipe(waitForSome("whoever the reminder is for"));
      expect(by).toEqual(["Anna"]);
    }),
  );
});

const waitsIn = (chat: ChatHost, id: ThreadId, count: number) =>
  chat.waitingIn(id).pipe(
    passing("100 millis"),
    waitUntil(`${count} that wait`, (all) => all === count),
  );

// Both are ways that a service has: conversations below a message, as in Slack, and chains of replies, as in Telegram.
describe.each([{ hasReplies: false }, { hasReplies: true }])("that nobody has stopped the agent (%o)", (options) => {
  it.effect.each([
    ["a reply", (name: string, on: string) => reply(name, "Nine", { on }), ["Nine"]],
    ["a reaction", (name: string, on: string) => react(name, "👍", { on }), []],
  ] as const)("is known where a later message has come to it first, and got %s", ([, answer, texts]) =>
    Effect.gen(function* () {
      const { quay, chat } = yield* linked(options);
      const { place, threadId, name } = yield* begin(chat, quay, "Pier", "Count the gulls", ANNA);
      // It waits for the end of the turn that Anna has a hand in, and what she says goes into that.
      yield* quay.says(place, "And the boats");
      yield* waitsIn(chat, threadId, 1);
      yield* quay.says(place, "Only the grey ones", { by: ANNA });
      yield* waitsIn(chat, threadId, 2);
      yield* chat.readsOn(threadId);
      yield* chat.heardBy("Only the grey ones");
      yield* chat.answers(threadId, answer(name, yield* numberOf(chat, threadId, "Only the grey ones")));
      yield* chat.heardBy("And the boats");
      yield* quay.signIn(place).pipe(
        passing("1 second"),
        waitUntil("a sign that the agent is at the other one", (now) => now !== undefined),
      );
      yield* chat.answers(threadId, answer(name, yield* numberOf(chat, threadId, "And the boats")));
      yield* doneWith(chat, place);
      expect(yield* textsIn(quay, place)).toEqual([...texts, ...texts]);
      expect(yield* notesIn(chat, threadId)).toEqual([]);
      expect(yield* quay.signIn(place)).toBeUndefined();
    }),
  );
});

/** Until the chat has seen who waits. */
const seenThere = TestClock.adjust("25 seconds");

describe("a message that has not come to the agent", () => {
  it.effect.each(["in the chat", "in Loft"])("is told that the agent was stopped, if the person did that %s", (where) =>
    Effect.gen(function* () {
      const { quay, chat } = yield* linked();
      const { place, threadId, name } = yield* begin(chat, quay, "Pier", "Count the gulls", ANNA);
      yield* quay.says(place, "And the boats");
      yield* waitsIn(chat, threadId, 1);
      const stop = { _tag: "StopRequested", thread: place, id: "stop", userId: ME, messageIds: [], raw: null } as const;
      yield* where === "in Loft" ? chat.ends(threadId, "stopped") : quay.deliver(stop);
      yield* doneWith(chat, place);
      const stopped = yield* textsIn(quay, place);
      yield* quay.says(place, "Go on");
      yield* chat.heardBy("Go on");
      yield* chat.answers(threadId, reply(name, "Nine boats"));
      yield* doneWith(chat, place);
      expect(stopped).toEqual(["Stopped."]);
      expect(yield* textsIn(quay, place)).toEqual(["Stopped.", "Nine boats"]);
    }),
  );

  it.effect("is told nothing of a stop where it only waits for its turn, and is answered in that", () =>
    Effect.gen(function* () {
      const { quay, chat, pier, dock, threadId } = yield* together();
      yield* quay.says(dock.place, "Count the gulls", { by: ANNA });
      yield* chat.heardBy("Count the gulls");
      yield* quay.says(dock.place, "And the boats");
      yield* quay.says(pier.place, "Is it open?", { by: ROBIN });
      yield* waitsIn(chat, threadId, 2);
      yield* seenThere;
      yield* chat.beginsLate(threadId);
      yield* chat.ends(threadId, "stopped");
      yield* chat.heardBy("Is it open?");
      yield* chat.answers(threadId, reply(pier.name, "Until six"));
      yield* doneWith(chat, pier.place);
      yield* doneWith(chat, dock.place);
      expect(yield* textsIn(quay, pier.place)).toEqual(["It is", "Until six"]);
      expect(yield* textsIn(quay, dock.place)).toEqual(["Nobody at Dock", "Stopped."]);
    }),
  );

  it.effect("is told nothing where it is lost, and the log has that", () => {
    const logged: Array<unknown> = [];
    const Logged = Logger.layer([Logger.make(({ message }) => logged.push(message))]);
    return Effect.gen(function* () {
      const { quay, chat, pier, dock, threadId } = yield* together();
      yield* quay.says(dock.place, "Count the gulls", { by: ANNA });
      yield* chat.heardBy("Count the gulls");
      yield* quay.says(pier.place, "Is it open?");
      yield* waitsIn(chat, threadId, 1);
      yield* seenThere;
      yield* chat.loses(threadId);
      yield* chat.answers(threadId, reply(dock.name, "Nine"));
      yield* doneWith(chat, pier.place);
      expect(yield* textsIn(quay, pier.place)).toEqual(["It is"]);
      expect(yield* textsIn(quay, dock.place)).toEqual(["Nobody at Dock", "Nine"]);
      expect(logged).toContainEqual([
        "A message from a chat never came to its agent",
        expect.objectContaining({ threadId }),
      ]);
    }).pipe(Effect.provide(Logged));
  });
});
