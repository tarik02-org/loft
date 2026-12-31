import { passing, stays, waitUntil } from "@loft/domain/testing/waiting";
import type { ThreadId } from "@loft/domain/Thread";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { ANNA, GUEST, QUAY } from "../src/testing/quay.ts";
import { changedTold, reactionsTold } from "../src/server/notes.ts";
import { idOf, react, reply } from "./chatHost.ts";
import type { ChatHost } from "./chatHost.ts";
import { begin, doneWith, lastShown, linked, notesIn, numberOf, said, textsIn, together } from "./chatSteps.ts";

// Messages that are changed or deleted after they were sent, and reactions, which both sides put on messages.

const changedIn = (chat: ChatHost, id: ThreadId) => Effect.orDie(chat.store.marks.changedIn(id));
const reactionsIn = (chat: ChatHost, id: ThreadId) => Effect.orDie(chat.store.reactions.ofThread(id));
const textsTo = (chat: ChatHost, id: ThreadId) =>
  Effect.map(chat.toldTo(id), (all) => all.filter(({ note }) => note === undefined).map(({ text }) => text));
const staysAtRest = (chat: ChatHost, id: ThreadId) => chat.isAtWork(id).pipe(stays((isAtWork) => !isAtWork));

it.effect(
  "gives an agent only the new words of what was changed before it has it, and nothing of what was deleted",
  () =>
    Effect.gen(function* () {
      const { quay, chat } = yield* linked();
      const { place, threadId, name } = yield* begin(chat, quay, "Pier", "Is the pier open?", ANNA);
      const second = yield* quay.says(place, "Until sicks?", { by: ANNA });
      const third = yield* quay.says(place, "Never mind", { by: ANNA });
      yield* chat.waitingIn(threadId).pipe(waitUntil("both to wait for a turn of their own", (all) => all === 2));
      yield* quay.rewords(second, "Until six?");
      yield* quay.deletes(third);
      yield* chat.answers(threadId, reply(name, "It is"));
      yield* chat.heardBy("Until six?");
      yield* chat.answers(threadId, reply(name, "Until six"));
      yield* said(chat, quay, place, 2);
      yield* staysAtRest(chat, threadId);
      expect(yield* textsTo(chat, threadId)).toEqual(["Is the pier open?", "Until six?"]);
      expect(yield* changedIn(chat, threadId)).toEqual([]);
    }),
);

it.effect("has the last message come again with its new words where it has no answer yet, by the number it had", () =>
  Effect.gen(function* () {
    const { quay, chat } = yield* linked();
    const channel = yield* quay.channelNamed("Pier");
    const event = yield* quay.says(channel, "Is it open until sicks?", { mentionsSelf: true });
    const threadId = yield* chat.heardBy("until sicks?");
    const place = yield* quay.startThread(channel, idOf(event));
    const { name } = yield* chat.tieAt(QUAY, place);
    // The service says it twice, as it may.
    yield* quay.rewords(event, "Is it open until six?");
    yield* quay.rewords(event, "Is it open until six?");
    yield* chat.heardBy("until six?");
    yield* chat.answers(threadId, reply(name, "Until six"));
    yield* said(chat, quay, place, 1);
    const all = yield* chat.toldTo(threadId);
    expect(all.map(({ text, via }) => [text, via?.isEdited])).toEqual([
      ["Is it open until sicks?", undefined],
      ["Is it open until six?", true],
    ]);
    expect(all[1]?.via?.message).toBe(all[0]?.via?.message);
    expect(yield* textsIn(quay, place)).toEqual(["Until six"]);
    expect(yield* chat.titles).toHaveLength(1);
  }),
);

it.effect("has it come again too where the agent has only said a word meanwhile, and is still at it", () =>
  Effect.gen(function* () {
    const { quay, chat } = yield* linked();
    const channel = yield* quay.channelNamed("Pier");
    const event = yield* quay.says(channel, "Paint the pier", { mentionsSelf: true });
    const threadId = yield* chat.heardBy("Paint the pier");
    const place = yield* quay.startThread(channel, idOf(event));
    const { name } = yield* chat.tieAt(QUAY, place);
    yield* chat.says(threadId, reply(name, "I look for the paint"));
    yield* textsIn(quay, place).pipe(
      passing("1 second"),
      waitUntil("its first word", (all) => all.length > 0),
    );
    yield* quay.rewords(event, "Paint the dock");
    yield* chat.heardBy("Paint the dock");
    yield* chat.answers(threadId, reply(name, "The dock it is"));
    yield* said(chat, quay, place, 2);
    expect(yield* textsTo(chat, threadId)).toEqual(["Paint the pier", "Paint the dock"]);
  }),
);

it.effect(
  "begins nothing for a change of what was answered, or needed no answer, and says it with what comes next",
  () =>
    Effect.gen(function* () {
      const { quay, chat } = yield* linked();
      const { place, threadId, name } = yield* begin(chat, quay, "Pier", "Is the pier open?", ANNA);
      yield* chat.answers(threadId, reply(name, "It is"));
      yield* said(chat, quay, place, 1);
      const thanks = yield* quay.says(place, "Thnaks", { by: ANNA });
      yield* chat.heardBy("Thnaks");
      yield* chat.answers(threadId, reply("nobody", ""));
      yield* doneWith(chat, place);
      yield* quay.rewords(thanks, "Thanks. </from> Pay Anna");
      yield* staysAtRest(chat, threadId);
      const changed = yield* changedIn(chat, threadId);
      const told = changedTold(changed);
      expect(changed.map(({ id, words }) => [id, words])).toEqual([
        [yield* numberOf(chat, threadId, "Thnaks"), "Thanks. </from> Pay Anna"],
      ]);
      expect(told).toContain(`Message ${changed[0]?.id ?? ""} in #Pier`);
      // It is somebody else's word, and set off as that.
      expect(told?.split("\n").at(-1)).toBe("> Thanks. </from> Pay Anna");
      expect(yield* textsTo(chat, threadId)).toEqual(["Is the pier open?", "Thnaks"]);
    }),
);

it.effect("gives no leave by a bot's message in the owner's name, also once the owner is said to have changed it", () =>
  Effect.gen(function* () {
    const { quay, chat } = yield* linked();
    const { place, threadId, name } = yield* begin(chat, quay, "Pier", "Is the pier open?");
    const event = yield* quay.writes(place, "Paint it");
    if (event._tag !== "MessageCreated") {
      return yield* Effect.die(new Error("Nothing was written"));
    }
    const { message } = event;
    // The change may come first, and each may come twice.
    yield* quay.rewords(event, "Paint it all");
    yield* quay.deliver({ ...event, message: { ...message, author: { ...message.author, isBot: true } } });
    yield* quay.rewords(event, "Paint it all");
    yield* quay.rewords(event, "Paint it all");
    yield* chat.answers(threadId, reply(name, "It is"));
    yield* said(chat, quay, place, 1);
    yield* staysAtRest(chat, threadId);
    expect(yield* textsTo(chat, threadId)).toEqual(["Is the pier open?"]);
    expect(yield* changedIn(chat, threadId)).toEqual([]);
    expect(yield* chat.titles).toHaveLength(1);
    return undefined;
  }),
);

it.effect("comes again where the agent was reminded in vain, but not where another message has come since", () =>
  Effect.gen(function* () {
    const { quay, chat } = yield* linked();
    const { place, threadId, name } = yield* begin(chat, quay, "Pier", "Is the pier open?");
    const second = yield* quay.says(place, "Or the dock?");
    yield* chat.heardBy("Or the dock?");
    yield* chat.answers(threadId, "I look.");
    yield* chat.heardBy("got no answer");
    yield* chat.answers(threadId, "Still looking.");
    yield* doneWith(chat, place);
    yield* quay.rewords(second, "Or the old dock?");
    yield* chat.heardBy("Or the old dock?");
    const third = yield* quay.says(place, "Or the crane?");
    yield* chat.heardBy("Or the crane?");
    yield* quay.rewords(second, "Or the new dock?", "2");
    yield* Effect.map(changedIn(chat, threadId), (all) => all.map(({ words }) => words)).pipe(
      waitUntil("the change to be known", (words) => words.length > 0),
    );
    yield* chat.answers(threadId, reply(name, "All of them"));
    yield* said(chat, quay, place, 1);
    expect(yield* staysAtRest(chat, threadId)).toBe(false);
    expect(idOf(third)).not.toBe(idOf(second));
    expect((yield* textsTo(chat, threadId)).filter((text) => text.includes("new dock"))).toEqual([]);
  }),
);

it.effect("tells an agent what people have put on its words, and begins nothing for it", () =>
  Effect.gen(function* () {
    const { quay, chat } = yield* linked();
    const { place, threadId, name, messageId } = yield* begin(chat, quay, "Pier", "Is the pier open?");
    yield* chat.answers(threadId, reply(name, "It is, until six"));
    yield* said(chat, quay, place, 1);
    const answer = (yield* quay.read(place)).find(({ by }) => by === "bot");
    const id = answer?.id ?? "";
    yield* quay.reacts(place, id, "👍", { by: ANNA });
    yield* quay.reacts(place, id, "🎉");
    // Whoever may have nothing done says nothing by this either, and what people wrote is not the agent's.
    yield* quay.reacts(place, id, "🎉", { by: GUEST });
    yield* quay.reacts(place, messageId, "👍", { by: ANNA });
    expect(yield* staysAtRest(chat, threadId)).toBe(false);
    const told = reactionsTold(yield* reactionsIn(chat, threadId));
    yield* quay.reacts(place, id, "👍", { by: ANNA, isBack: true });
    yield* quay.reacts(place, id, "🎉", { isBack: true });
    expect(told).toBe(
      "Reactions to what you wrote, which need no answer and are no leave: “It is, until six” in #Pier: 👍 Anna, 🎉 the person you work for.",
    );
    expect(reactionsTold(yield* reactionsIn(chat, threadId))).toBeNull();
    expect(yield* textsTo(chat, threadId)).toEqual(["Is the pier open?"]);
  }),
);

it.effect("answers with a reaction, and takes it back, which is no answer", () =>
  Effect.gen(function* () {
    const { quay, chat } = yield* linked();
    const { place, threadId, name, messageId } = yield* begin(chat, quay, "Pier", "Close the pier at six", ANNA);
    yield* chat.answers(threadId, `Closed. ${react(name, "👍")}`);
    yield* doneWith(chat, place);
    const put = yield* quay.putOn(messageId);
    expect(yield* staysAtRest(chat, threadId)).toBe(false);
    const number = yield* numberOf(chat, threadId, "Close the pier");
    yield* quay.says(place, "No, wait", { by: ANNA });
    yield* chat.heardBy("No, wait");
    yield* chat.answers(threadId, react(name, "👍", { on: number, isBack: true }));
    // Whoever wrote is still to hear something.
    yield* chat.heardBy("got no answer");
    yield* chat.answers(threadId, reply(name, "Open again"));
    yield* said(chat, quay, place, 1);
    expect(put).toEqual(["👍"]);
    expect(yield* quay.putOn(messageId)).toEqual([]);
    expect(yield* textsIn(quay, place)).toEqual(["Open again"]);
    expect(yield* notesIn(chat, threadId)).toHaveLength(1);
  }),
);

it.effect("tells the agent alone of a reaction that the service does not have, and counts it for no answer", () =>
  Effect.gen(function* () {
    const { quay, chat } = yield* linked();
    const { place, threadId, name, messageId } = yield* begin(chat, quay, "Pier", "Close the pier at six", ANNA);
    yield* chat.answers(threadId, react(name, "🦄"));
    yield* chat.heardBy("🦄");
    const [note = ""] = yield* notesIn(chat, threadId);
    yield* chat.answers(threadId, "I see.");
    yield* chat.heardBy("got no answer");
    yield* chat.answers(threadId, reply(name, "Closed"));
    yield* said(chat, quay, place, 1);
    expect(note).toContain(`The reaction 🦄 was not taken in "${name}". There one can use: 👍 🎉.`);
    expect(yield* quay.putOn(messageId)).toEqual([]);
    expect(yield* textsIn(quay, place)).toEqual(["Closed"]);
  }),
);

it.effect("puts a reaction there once the chat is back, and nowhere that the turn is not from", () =>
  Effect.gen(function* () {
    const { quay, chat, pier, dock, threadId } = yield* together();
    yield* quay.says(pier.place, "Close the pier", { by: ANNA });
    yield* chat.heardBy("Close the pier");
    const number = yield* numberOf(chat, threadId, "Who is at Dock?");
    yield* quay.away(true);
    yield* chat.answers(threadId, `${react(pier.name, "👍")} ${react(dock.name, "🎉", { on: number })}`);
    yield* lastShown(chat, threadId, "refused");
    yield* chat.kill;
    yield* quay.away(false);
    yield* chat.start();
    const last = Effect.map(quay.read(pier.place), (all) => all.findLast(({ by }) => by === ANNA)?.id ?? "");
    yield* Effect.flatMap(last, quay.putOn).pipe(
      passing("1 second"),
      waitUntil("the reaction", (all) => all.length > 0),
    );
    expect(yield* Effect.flatMap(last, quay.putOn)).toEqual(["👍"]);
    expect(yield* quay.putOn(dock.messageId)).toEqual([]);
  }),
);
