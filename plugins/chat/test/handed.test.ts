import { passing, waitUntil } from "@loft/domain/testing/waiting";
import type { ThreadId } from "@loft/domain/Thread";
import { mentionHref } from "@loft/domain/Mention";
import { expect, it } from "@effect/vitest";
import * as ChatThread from "effect/chat/ChatThread";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";

import { ANNA, ME, QUAY } from "../src/testing/quay.ts";
import { idOf, reply } from "./chatHost.ts";
import type { ChatHost } from "./chatHost.ts";
import { also, begin, linked, said, textsIn } from "./chatSteps.ts";

// A place of one thread goes on in another one, with no more than what was said there.

/** What people have said in a thread, without what the plugin tells its agent. */
const wordsTo = (chat: ChatHost, id: ThreadId) =>
  Effect.map(chat.toldTo(id), (all) => all.filter(({ note }) => note === undefined));
/** A place where the agent has answered, and is asked something more. */
const desk = Effect.fnUntraced(function* (by?: string) {
  const { quay, chat, direct } = yield* linked();
  const pier = yield* begin(chat, quay, "Pier", "The crane is stuck", by);
  yield* chat.answers(pier.threadId, reply(pier.name, "I see"));
  yield* said(chat, quay, pier.place, 1);
  yield* quay.says(pier.place, "Take care of it", by === undefined ? {} : { by });
  yield* chat.heardBy("Take care of it");
  return { quay, chat, direct, pier };
});

it.effect("goes on in a thread of its own at the owner's word, with what was said there and all that comes later", () =>
  Effect.gen(function* () {
    const { quay, chat, pier } = yield* desk();
    const { asked, said: told } = yield* chat.handsOn(pier.threadId, { place: "pier", title: "A stuck crane" });
    yield* chat.answers(pier.threadId, reply(pier.name, "Not from here any more"));
    const own = yield* chat.heardBy("Take care of it");
    yield* quay.says(pier.place, "Is it done?");
    yield* chat.heardBy("Is it done?");
    yield* chat.answers(own, reply("pier", "It is"));
    yield* said(chat, quay, pier.place, 2);
    const [first, ...later] = yield* wordsTo(chat, own);
    expect(asked).toEqual([]);
    expect(told).toContain("A stuck crane");
    expect((first?.before ?? []).map(({ writer, text }) => [writer.id, text])).toEqual([
      [ME, "The crane is stuck"],
      ["bot", "I see"],
    ]);
    expect(first?.from).toBeUndefined();
    expect(later.map(({ text }) => text)).toEqual(["Is it done?"]);
    expect((yield* wordsTo(chat, pier.threadId)).map(({ text }) => text)).toEqual([
      "The crane is stuck",
      "Take care of it",
    ]);
    expect(yield* chat.movesIn(pier.threadId)).toEqual(["#Pier goes on in “A stuck crane”"]);
    expect(yield* textsIn(quay, pier.place)).toEqual(["I see", "It is"]);
  }),
);

it.effect(
  "goes on where the last message has come to the agent before the one that it is at, and not before both",
  () =>
    Effect.gen(function* () {
      const { quay, chat, pier } = yield* desk(ANNA);
      yield* quay.says(pier.place, "Close the pier");
      yield* quay.says(pier.place, "Quickly", { by: ANNA });
      yield* chat.waitingIn(pier.threadId).pipe(
        passing("100 millis"),
        waitUntil("both to wait", (count) => count === 2),
      );
      yield* chat.readsOn(pier.threadId);
      const early = yield* chat.handsOn(pier.threadId, { place: "pier", title: "A stuck crane" });
      yield* chat.answers(pier.threadId, reply(pier.name, "I do"));
      yield* chat.heardBy("Close the pier");
      const { said: told } = yield* chat.handsOn(pier.threadId, { place: "pier", title: "A closed pier" });
      expect(early.said).toContain("Another message from");
      expect(told).toContain("A closed pier");
    }),
);

it.effect("goes on once, however often the same call runs, and not again with the same message", () =>
  Effect.gen(function* () {
    const { chat, pier } = yield* desk();
    const first = yield* chat.handsOn(pier.threadId, { place: "pier", title: "A stuck crane" }, "one call");
    // As after a restart, where nobody knows how far it got.
    const again = yield* chat.handsOn(pier.threadId, { place: "pier", title: "A stuck crane" }, "one call");
    // Its first message may ask for just that, and would go from thread to thread without end.
    const own = yield* chat.heardBy("Take care of it");
    const further = yield* chat.handsOn(own, { place: "pier", title: "An even more stuck crane" });
    const another = yield* chat.handsOn(pier.threadId, { place: "pier", title: "A stuck crane" }, "another call");
    expect(first.said).toContain("A stuck crane");
    expect(again).toEqual(first);
    expect(further.said).toContain('"pier" was handed on with its last message already');
    expect(another.said).toContain('There is no place "pier" in this conversation');
    expect((yield* chat.titles).filter((title) => title.includes("stuck crane"))).toEqual(["A stuck crane"]);
  }),
);

it.effect("asks the owner also while what the agent said before is still on its way to the place", () =>
  Effect.gen(function* () {
    const { quay, chat } = yield* linked();
    const pier = yield* begin(chat, quay, "Pier", "The crane is stuck", ANNA);
    const isOnItsWay = yield* quay.slows("I see", "1 hour");
    yield* chat.answers(pier.threadId, reply(pier.name, "I see"));
    yield* isOnItsWay.pipe(
      passing("1 millis"),
      waitUntil("it to be on its way", (is) => is),
    );
    yield* quay.says(pier.place, "Take care of it", { by: ANNA });
    yield* chat.heardBy("Take care of it");
    const { asked } = yield* chat.handsOn(pier.threadId, { place: "pier", title: "A stuck crane" });
    expect(asked).toEqual(["#Pier goes on in a new thread, “A stuck crane”"]);
  }),
);

it.effect("takes a call for done only of what it has handed on, as the ID of a call may come again", () =>
  Effect.gen(function* () {
    const { quay, chat, pier } = yield* desk();
    yield* also(chat, quay, pier.threadId, "Office");
    yield* chat.inApp(pier.threadId, "Give both to somebody else");
    const first = yield* chat.handsOn(pier.threadId, { place: "office", title: "The late rent" }, "call_0");
    const second = yield* chat.handsOn(pier.threadId, { place: "pier", title: "A stuck crane" }, "call_0");
    expect(first.said).toContain("The late rent");
    expect(second.said).toContain("A stuck crane");
    expect(yield* chat.titles).toEqual(expect.arrayContaining(["A stuck crane", "The late rent"]));
  }),
);

it.effect(
  "asks the owner before a colleague's place goes on, which stays the colleague's, and only in a new thread",
  () =>
    Effect.gen(function* () {
      const { quay, chat, pier } = yield* desk(ANNA);
      const other = yield* begin(chat, quay, "Office", "The rent goes up");
      const thread = mentionHref({ kind: "thread", id: other.threadId });
      const refused = yield* chat.handsOn(pier.threadId, { place: "pier", thread });
      const { asked } = yield* chat.handsOn(pier.threadId, { place: "pier", title: "A stuck crane" });
      yield* chat.ends(pier.threadId);
      const own = yield* chat.heardBy("Take care of it");
      expect(refused.said).toContain(
        "Only the person you work for can have you hand a place on to a thread that is there",
      );
      expect(asked).toEqual(["#Pier goes on in a new thread, “A stuck crane”"]);
      expect(yield* chat.askedBy(own)).toEqual(["Anna"]);
    }),
);

it.effect("comes back to where it was, once, and not while a message waits there", () =>
  Effect.gen(function* () {
    const { quay, chat, pier } = yield* desk();
    yield* chat.handsOn(pier.threadId, { place: "pier", title: "A stuck crane" });
    yield* chat.answers(pier.threadId, '<reply to="nobody"/>');
    const own = yield* chat.heardBy("Take care of it");
    yield* chat.answers(own, reply("pier", "I do"));
    yield* said(chat, quay, pier.place, 2);
    const move = yield* Effect.orDie(chat.store.moves.get(yield* chat.lastMove));
    const { handing } = yield* chat.chats;
    yield* handing.takeBack(move?.id ?? "");
    const again = yield* Effect.flip(handing.takeBack(move?.id ?? ""));
    yield* quay.says(pier.place, "Back at the desk");
    expect(yield* chat.heardBy("Back at the desk")).toBe(pier.threadId);
    expect(again).toMatchObject({ detail: "It has gone somewhere else since then." });
    expect((yield* chat.movesIn(own)).at(-1)).toBe("#Pier went back to “The crane is stuck”");
  }),
);

it.effect("is only what one message of a channel is about, where the agent reads that in bundles", () =>
  Effect.gen(function* () {
    const { quay, chat } = yield* linked();
    const yard = yield* quay.channelNamed("Yard");
    const about = { _tag: "Place", place: ChatThread.toString(yard) } as const;
    yield* chat.store.rules.set(QUAY, { about, says: { hears: { _tag: "Bundled", minutes: 60 } } }).pipe(Effect.orDie);
    const stuck = yield* quay.says(yard, "The gate of the yard is stuck", { by: ANNA });
    yield* quay.says(yard, "Lunch?", { by: ANNA });
    yield* TestClock.adjust("61 minutes");
    const id = yield* chat.heardBy("This is what people said in #Yard");
    const wanted = { place: "yard", message: "gate of the YARD", title: "A stuck gate" };
    const { asked } = yield* chat.handsOn(id, wanted);
    const own = yield* chat.heardBy("The gate of the yard is stuck");
    yield* chat.answers(own, reply("yard", "I look at it"));
    const place = ChatThread.make("quay", `${yard.id}/${idOf(stuck)}`);
    yield* textsIn(quay, place).pipe(
      passing("1 second"),
      waitUntil("the answer below the message", (all) => all.length > 0),
    );
    const [first] = yield* chat.toldTo(own);
    const ties = yield* Effect.orDie(chat.store.ties.ofThread(id));
    expect(asked).toEqual(["“The gate of the yard is stuck” in #Yard goes on in a new thread, “A stuck gate”"]);
    expect([first?.text, first?.writer?.name]).toEqual(["The gate of the yard is stuck", "Anna"]);
    expect(ties.map(({ name }) => name)).toEqual(["yard"]);
    expect(yield* textsIn(quay, place)).toEqual(["I look at it"]);
    expect(yield* textsIn(quay, yard)).toEqual([]);
  }),
);

it.effect("is never the direct chat of the owner, nor a place of another turn", () =>
  Effect.gen(function* () {
    const { quay, chat, direct, pier } = yield* desk(ANNA);
    yield* quay.says(direct, "Take this somewhere else");
    const inbox = yield* chat.heardBy("Take this somewhere else");
    const ofDirect = yield* chat.handsOn(inbox, { place: "direct", title: "Elsewhere" });
    const ofNone = yield* chat.handsOn(pier.threadId, { place: "direct", title: "Elsewhere" });
    expect(ofDirect.said).toContain("to a conversation that has sent something there");
    expect(ofNone.said).toContain('There is no place "direct" in this conversation');
    expect(yield* chat.titles).not.toContain("Elsewhere");
  }),
);
