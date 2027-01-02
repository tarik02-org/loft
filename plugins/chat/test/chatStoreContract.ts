import { describe, expect, layer } from "@effect/vitest";
import { RequestId } from "@loft/domain/Request";
import { BranchId } from "@loft/domain/Thread";
import type { ThreadId } from "@loft/domain/Thread";
import type { ProjectId } from "@loft/domain/Project";
import type { MessageCreated } from "effect/chat/ChatEvent";
import type { ChatMessage } from "effect/chat/ChatMessage";
import * as ChatThread from "effect/chat/ChatThread";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";

import { ConnectionId } from "../src/contract/Chat.ts";
import { ChatStore } from "../src/server/ChatStore.ts";
import { againKey } from "../src/server/store/messages.ts";
import type { NewReply } from "../src/server/store/replies.ts";
import type { TieId } from "../src/server/store/ties.ts";

/** What rows of the chat are about, wherever that is kept, and the clock by which they grow old. */
export class ChatGround extends Context.Service<
  ChatGround,
  {
    readonly thread: Effect.Effect<ThreadId>;
    readonly projectOf: (id: ThreadId) => Effect.Effect<ProjectId>;
    readonly now: Effect.Effect<number>;
    /** All that is there is older by so much. */
    readonly passes: (time: Duration.Input) => Effect.Effect<unknown>;
  }
>()("@loft/plugin-chat/test/ChatGround") {}

const MINUTE = 60_000;
let made = 0;
/** Another one for each test, so that none sees what is of another. */
export const newConnection = (): ConnectionId => ConnectionId.make(`quay:${(made += 1)}`);
const passes = (time: Duration.Input) => Effect.flatMap(ChatGround, (ground) => ground.passes(time));

/** What somebody has written, so many minutes ago. */
export const written = Effect.fnUntraced(function* (id: string, minutesAgo = 0) {
  const now = yield* Effect.flatMap(ChatGround, (ground) => ground.now);
  const thread = ChatThread.make("quay", "pier");
  const message: ChatMessage = {
    id,
    thread,
    author: { id: "u-anna", name: "Anna", isBot: false, isSelf: false },
    text: `Said in ${id}`,
    mentions: [],
    attachments: [],
    timestamp: DateTime.makeUnsafe(Math.floor(now) - minutesAgo * MINUTE),
    raw: null,
  };
  return { _tag: "MessageCreated", thread, kind: "channel", message, raw: null } satisfies MessageCreated;
});
interface TieOptions {
  readonly connectionId?: ConnectionId;
  readonly threadId?: ThreadId;
  readonly minutesAgo?: number;
}
/** A place of this name that goes to a thread. */
export const tied = Effect.fnUntraced(function* (
  name: string,
  { connectionId = newConnection(), threadId: given, minutesAgo = 0 }: TieOptions = {},
) {
  const { ties, talks } = yield* ChatStore;
  const threadId = given ?? (yield* Effect.flatMap(ChatGround, ({ thread }) => thread));
  const id = yield* ties.newId;
  const { message } = yield* written(`first in ${name}`, minutesAgo);
  yield* ties.add(id, { connectionId, place: name, channel: name, threadId, name, called: `#${name}` }, message);
  yield* talks.add(threadId, null);
  return { id, connectionId, threadId, place: name };
});
export const markIn = Effect.fnUntraced(function* (tie: TieId, messageId: string, heardId?: string) {
  const { marks } = yield* ChatStore;
  const heard = heardId === undefined ? {} : { heardId };
  const all = yield* marks.add(tie, [{ messageId, authorId: "u-anna", author: "Anna", ...heard }]);
  const id = yield* Effect.fromNullishOr(all.get(messageId));
  return yield* Effect.flatMap(marks.named(id), Effect.fromNullishOr);
});
type Tied = Effect.Success<ReturnType<typeof tied>>;
const replyTo = ({ id: tieId, threadId, place }: Tied, position: number | null, nth = 0) =>
  ({ threadId, tieId, place, position, nth }) satisfies Partial<NewReply>;
/** Whose turn it is to be told now, of these threads. */
const untoldOf = (id: ThreadId, all = false) =>
  Effect.flatMap(ChatStore, ({ talks }) =>
    Effect.map(talks.untold(all), (found) => found.find(({ threadId }) => threadId === id)?.connections),
  );
const TURN = { ordinal: 1, hasPerson: true, lastSentAs: null };

/** A channel, `old`, that is `new` from now on. */
const quayAt = (id: string) => ChatThread.make("quay", id);
const placeAt = (id: string) => ChatThread.toString(quayAt(id));
const beforeNow = (id: string) => `before-${id}`;
const renaming = (aside: string | null = null) => ({
  from: quayAt("old"),
  to: quayAt("new"),
  placeNow: (place: ChatThread.ChatThread) => {
    const [channel, message] = place.id.split("/");
    return channel !== "old" ? place : quayAt(message === undefined ? "new" : `new/${beforeNow(message)}`);
  },
  below: (message: string) => quayAt(`new/${message}`),
  messageNow: beforeNow,
  aside: aside === null ? null : quayAt(aside),
});

/** What the tables of the chat promise, wherever they are. */
export const chatStoreContract = <E>(where: Layer.Layer<ChatStore | ChatGround, E>) => {
  layer(where)("the store of the chat", (it) => {
    it.effect("keeps what was heard once, until a thread has it, in the order in which it was written", () =>
      Effect.gen(function* () {
        const { messages } = yield* ChatStore;
        const id = newConnection();
        const ofThis = Effect.map(messages.waiting, (all) => all.filter(({ connectionId }) => connectionId === id));
        yield* messages.keep(id, "late", yield* written("late"));
        yield* messages.keep(id, "early", yield* written("early", 5));
        yield* messages.keep(id, "early", yield* written("early again", 9));
        const waiting = yield* ofThis;
        const [early, late] = waiting.map((one) => one.id);
        const isWaiting = yield* messages.lock({ id: early ?? "", version: 0 });
        yield* messages.done(early ?? "");
        yield* messages.keep(id, "early", yield* written("early"));
        yield* messages.later(late ?? "", 60);
        const meanwhile = yield* ofThis;
        const isDone = yield* messages.lock({ id: early ?? "", version: 0 });
        yield* passes("2 minutes");
        const again = yield* ofThis;
        expect(waiting.map(({ event }) => event.message.text)).toEqual(["Said in early", "Said in late"]);
        expect([isWaiting, isDone]).toEqual([true, false]);
        expect(meanwhile).toEqual([]);
        expect(again.map(({ event, tries }) => [event.message.id, tries])).toEqual([["late", 1]]);
      }),
    );

    it.effect("knows for a month what was heard and who asked, also of what was passed over", () =>
      Effect.gen(function* () {
        const { messages } = yield* ChatStore;
        const id = newConnection();
        const event = yield* written("one");
        const passed = [yield* messages.passOver(id, "one", event), yield* messages.passOver(id, "one", event)];
        const row = yield* messages.rowOf(id, "one", event.message);
        const asker = { who: { service: "quay", place: "harbour", id: "u-anna" }, levels: ["ask"] as const };
        yield* messages.setAsker(row, asker);
        const known = [yield* messages.rowOf(id, "one", event.message), yield* messages.askerOf(row)];
        yield* passes("29 days");
        yield* messages.forgetOld;
        const isStillKnown = !(yield* messages.passOver(id, "one", event));
        yield* passes("2 days");
        yield* messages.forgetOld;
        const isForgotten = yield* messages.passOver(id, "one", event);
        expect(passed).toEqual([true, false]);
        expect(known).toEqual([row, { ...asker, connectionId: id }]);
        expect([isStillKnown, isForgotten]).toEqual([true, true]);
        expect(yield* messages.askerOf("nothing that is an ID")).toBeUndefined();
      }),
    );

    it.effect("has the place first that somebody wrote in last, and never goes back in what was read there", () =>
      Effect.gen(function* () {
        const { ties } = yield* ChatStore;
        const pier = yield* tied("pier", { minutesAgo: 60 });
        const more = { connectionId: pier.connectionId, threadId: pier.threadId };
        const dock = yield* tied("dock", { ...more, minutesAgo: 30 });
        const namesOf = Effect.map(ties.ofThread(pier.threadId), (all) => all.map(({ name }) => name));
        const before = yield* namesOf;
        yield* ties.awaits(pier.id, "chat:new", (yield* written("new", 10)).message);
        yield* ties.awaits(pier.id, "chat:old", (yield* written("old", 50)).message);
        yield* ties.readUpTo(pier.id, (yield* written("older", 55)).message);
        const read = yield* ties.at(pier.connectionId, "pier");
        yield* passes("1 day");
        const recent = yield* ties.since(pier.connectionId, 2);
        yield* passes("2 days");
        const old = yield* ties.since(pier.connectionId, 2);
        expect(before).toEqual(["dock", "pier"]);
        expect(yield* namesOf).toEqual(["pier", "dock"]);
        expect(read).toMatchObject({ id: pier.id, lastId: "new", awaited: "chat:old", called: "#pier" });
        expect([recent.length, old.length]).toEqual([2, 0]);
        expect((yield* ties.some([dock.id, crypto.randomUUID()])).map(({ id }) => id)).toEqual([dock.id]);
      }),
    );

    it.effect("owes a place an answer once the agent has its message, and nothing once the place is handed on", () =>
      Effect.gen(function* () {
        const { ties } = yield* ChatStore;
        const { id, connectionId } = yield* tied("lock");
        const { threadId } = yield* tied("other");
        yield* ties.awaits(id, "chat:one", (yield* written("one")).message);
        yield* ties.reached(id, "chat:one", 3);
        const owed = yield* ties.get(id);
        const answered = [yield* ties.answered(id, "chat:another"), yield* ties.answered(id, "chat:one")];
        yield* ties.writing(id);
        yield* ties.move(id, { threadId, name: "slip" });
        const moved = yield* ties.lock(id);
        yield* ties.settled(id);
        expect(owed).toMatchObject({ awaited: "chat:one", reached: "chat:one", owes: "answer", owesTurn: 3 });
        expect(answered).toEqual([false, true]);
        expect(moved).toMatchObject({
          connectionId,
          threadId,
          name: "slip",
          reached: null,
          owes: null,
          isWriting: true,
        });
        expect(yield* ties.get(id)).toMatchObject({ isWriting: false });
      }),
    );

    it.effect("knows of each message whether the agent has it, in whatever order they come to it", () =>
      Effect.gen(function* () {
        const { ties } = yield* ChatStore;
        const { id } = yield* tied("berth");
        const { threadId } = yield* tied("mole");
        const unread = Effect.map(ties.get(id), (tie) => [tie?.awaited, tie?.unread]);
        for (const [index, name] of ["one", "two", "three"].entries()) {
          yield* ties.awaits(id, `chat:${name}`, (yield* written(name, 10 - index)).message);
        }
        yield* ties.reached(id, "chat:two", 1);
        const afterOne = yield* unread;
        yield* ties.withdrawn(id, "chat:three");
        const withoutLast = yield* unread;
        yield* ties.withdrawn(id, "chat:one");
        const withoutAll = yield* unread;
        yield* ties.awaits(id, "chat:four", (yield* written("four", 5)).message);
        yield* ties.awaits(id, "chat:four", (yield* written("four", 5)).message);
        const again = yield* unread;
        yield* ties.answered(id, "chat:four");
        const answered = yield* unread;
        yield* ties.awaits(id, "chat:five", (yield* written("five", 4)).message);
        yield* ties.move(id, { threadId, name: "jetty" });
        expect(afterOne).toEqual(["chat:three", ["chat:one", "chat:three"]]);
        expect(withoutLast).toEqual(["chat:one", ["chat:one"]]);
        expect(withoutAll).toEqual([null, []]);
        expect(again).toEqual(["chat:four", ["chat:four"]]);
        expect(answered).toEqual([null, []]);
        expect(yield* unread).toEqual([null, []]);
      }),
    );

    it.effect("lets several threads write first into a place that is tied, each once and until it is gone", () =>
      Effect.gen(function* () {
        const { ties, talks } = yield* ChatStore;
        const pier = yield* tied("pier");
        const { connectionId } = pier;
        const other = yield* Effect.flatMap(ChatGround, ({ thread }) => thread);
        const first = { connectionId, channel: "pier", called: "#pier" };
        yield* ties.addFirst({ ...first, threadId: pier.threadId, name: "pier-2" });
        yield* ties.addFirst({ ...first, threadId: pier.threadId, name: "pier-3" });
        yield* ties.addFirst({ ...first, threadId: other, name: "pier" });
        const namesOf = (id: ThreadId) =>
          Effect.map(ties.ofThread(id), (all) => all.map(({ name, isFirst }) => ({ name, isFirst })));
        expect((yield* namesOf(pier.threadId)).toSorted((one, two) => one.name.localeCompare(two.name))).toEqual([
          { name: "pier", isFirst: false },
          { name: "pier-2", isFirst: true },
        ]);
        expect(yield* namesOf(other)).toEqual([{ name: "pier", isFirst: true }]);
        // What is heard there is for the one that it is tied to.
        expect((yield* ties.at(connectionId, "pier"))?.id).toBe(pier.id);
        expect((yield* ties.since(connectionId, 2)).map(({ id }) => id)).toEqual([pier.id]);
        yield* talks.add(other, null);
        expect(yield* untoldOf(other)).toBeUndefined();
      }),
    );

    it.effect("knows whose an answer is below what a thread wrote first", () =>
      Effect.gen(function* () {
        const { openings } = yield* ChatStore;
        const [one, other] = [newConnection(), newConnection()];
        const thread = Effect.flatMap(ChatGround, (ground) => ground.thread);
        const [first, second] = [yield* thread, yield* thread];
        yield* openings.add(one, "pier/1", first);
        yield* openings.add(one, "pier/1", second);
        expect(yield* openings.at(one, "pier/1")).toBe(first);
        expect(yield* openings.at(one, "pier/2")).toBeUndefined();
        expect(yield* openings.at(other, "pier/1")).toBeUndefined();
      }),
    );

    it.effect("has one thread for a place, and one place for a name in a thread", () =>
      Effect.gen(function* () {
        const pier = yield* tied("pier");
        const { connectionId, threadId } = pier;
        const same = yield* Effect.exit(tied("pier", { connectionId }));
        const named = yield* Effect.exit(tied("pier", { threadId }));
        expect([same._tag, named._tag]).toEqual(["Failure", "Failure"]);
      }),
    );

    it.effect("calls a message by the same number each time, and finds nothing by what is none", () =>
      Effect.gen(function* () {
        const { marks } = yield* ChatStore;
        const { id } = yield* tied("pier");
        const { id: other } = yield* tied("dock");
        const heardId = crypto.randomUUID();
        const first = yield* markIn(id, "m1");
        const heard = yield* markIn(id, "m1", heardId);
        const again = yield* markIn(id, "m1");
        const elsewhere = yield* markIn(other, "m1");
        const nothing = yield* Effect.forEach(["", "m1", "1; DROP", "9".repeat(18), "9".repeat(40)], marks.named);
        expect([heard.id, again.id]).toEqual([first.id, first.id]);
        expect(elsewhere.id).not.toBe(first.id);
        expect(yield* marks.heardAs(id, heardId)).toEqual(first);
        expect(yield* marks.heardAs(other, heardId)).toBeUndefined();
        expect(nothing.every((one) => one === undefined)).toBe(true);
      }),
    );

    it.effect("forgets the number of a message after a month, but not that of one that was answered", () =>
      Effect.gen(function* () {
        const { marks, replies } = yield* ChatStore;
        const pier = yield* tied("pier");
        const [plain, answered] = [yield* markIn(pier.id, "plain"), yield* markIn(pier.id, "answered")];
        const answers = { mark: answered, isSure: true, quote: null };
        yield* replies.add({ ...replyTo(pier, 1), state: "sent", answers });
        yield* passes("31 days");
        yield* marks.forgetOld;
        expect(yield* marks.named(plain.id)).toBeUndefined();
        expect(yield* marks.named(answered.id)).toEqual(answered);
      }),
    );

    it.effect("keeps forwarded messages in order through retries and delivery until the reply goes", () =>
      Effect.gen(function* () {
        const { marks, replies } = yield* ChatStore;
        const pier = yield* tied("pier");
        const [one, two] = [yield* markIn(pier.id, "one"), yield* markIn(pier.id, "two")];
        const forwards = [two, one, two];
        yield* passes("29 days");
        const id = yield* replies.add({ ...replyTo(pier, 1), state: "waiting", text: "", forwards });
        yield* passes("36 hours");
        yield* marks.forgetOld;
        expect(yield* replies.pending(pier.threadId)).toMatchObject([{ forwards }]);

        yield* replies.posted(id, ["first"]);
        yield* marks.forgetOld;
        expect(yield* replies.pending(pier.threadId)).toMatchObject([{ forwards, posted: ["first"] }]);
        yield* replies.ends(id, null);
        yield* marks.forgetOld;
        expect(yield* replies.shown(pier.threadId)).toMatchObject([
          { forwarded: forwards.map(({ messageId }) => ({ messageId })) },
        ]);

        yield* replies.remove(id);
        yield* marks.forgetOld;
        expect(yield* marks.named(one.id)).toBeUndefined();
      }),
    );

    it.effect("has what waits in the order in which it was said, after what is to be taken back", () =>
      Effect.gen(function* () {
        const { replies } = yield* ChatStore;
        const pier = yield* tied("pier");
        const other = yield* tied("dock");
        yield* replies.add({ ...replyTo(pier, 1), state: "waiting", text: "one" });
        const cut = yield* replies.add({ ...replyTo(pier, null), state: "writing" });
        const elsewhere = yield* replies.add({ ...replyTo(other, null), state: "writing" });
        yield* replies.posted(cut, ["m1", "m2"]);
        yield* replies.add({ ...replyTo(pier, 2), state: "waiting", text: "two" });
        yield* replies.add({ ...replyTo(pier, 3), state: "sent" });
        yield* replies.startOver(pier.threadId);
        const pending = yield* replies.pending(pier.threadId);
        const ofOther = yield* replies.pending(other.threadId);
        yield* replies.remove(cut);
        yield* replies.gone(elsewhere);
        const left = yield* replies.pending(pier.threadId);
        expect(pending).toMatchObject([
          { id: cut, isGone: true, posted: ["m1", "m2"] },
          { isGone: false, text: "one", posted: [], answers: null, forwards: null },
          { isGone: false, text: "two" },
        ]);
        expect(left.map(({ text }) => text)).toEqual(["one", "two"]);
        expect(ofOther).toEqual([]);
        expect(yield* replies.pending(other.threadId)).toMatchObject([{ id: elsewhere, isGone: true }]);
      }),
    );

    it.effect("tells once what other threads have sent to a chat, also below a message there", () =>
      Effect.gen(function* () {
        const { replies, ties } = yield* ChatStore;
        const direct = yield* tied("direct");
        const { connectionId } = direct;
        const others = [yield* tied("one"), yield* tied("two")] as const;
        const sendTo = Effect.fnUntraced(function* ({ threadId }: Tied, position: number, begins: string) {
          yield* ties.addFirst({ connectionId, channel: "direct", threadId, name: "direct", called: "Quay" });
          const tie = (yield* ties.ofThread(threadId)).find(({ isFirst }) => isFirst);
          const at = { threadId, tieId: tie?.id ?? null, place: "direct", nth: 0 };
          const id = yield* replies.add({ ...at, position: null, state: "writing", begins: "" });
          const whole = { position, state: "sent", begins } as const;
          return { id, sent: replies.became(id, whole) };
        });
        yield* replies.add({ ...replyTo(direct, 1), state: "sent", begins: "My own" });
        yield* replies.add({ ...replyTo(others[0], 1), state: "sent", begins: "To another chat" });
        yield* (yield* sendTo(others[0], 2, "First")).sent;
        const late = yield* sendTo(others[1], 1, "Late");
        const tell = Effect.map(replies.tellOthers(connectionId, "direct", direct.threadId), (all) =>
          all.map(({ threadId, begins }) => [threadId, begins]),
        );
        const told = [yield* tell, yield* tell];
        // It was begun before that, and is there only now.
        yield* late.sent;
        expect([...told, yield* tell, yield* tell]).toEqual([
          [[others[0].threadId, "First"]],
          [],
          [[others[1].threadId, "Late"]],
          [],
        ]);
        expect(yield* replies.hasSentTo(connectionId, "direct", others[1].threadId)).toBe(true);
        expect(yield* replies.hasSentTo(others[0].connectionId, "one", others[1].threadId)).toBe(false);
      }),
    );

    it.effect("counts what is being written to a chat as sent once something of it is there", () =>
      Effect.gen(function* () {
        const { replies } = yield* ChatStore;
        const { connectionId, threadId: own } = yield* tied("direct");
        const { threadId } = yield* tied("other");
        const { ties } = yield* ChatStore;
        yield* ties.addFirst({ connectionId, channel: "direct", threadId, name: "direct", called: "Quay" });
        const tie = (yield* ties.ofThread(threadId)).find(({ isFirst }) => isFirst);
        const at = { threadId, tieId: tie?.id ?? null, place: "direct", nth: 0 };
        const id = yield* replies.add({ ...at, position: null, state: "writing", begins: "Here" });
        const seen = Effect.all([
          Effect.map(replies.tellOthers(connectionId, "direct", own), (all) => all.map(({ begins }) => begins)),
          replies.hasSentTo(connectionId, "direct", threadId),
        ]);
        const before = yield* seen;
        yield* replies.posted(id, ["m1"]);
        const during = yield* seen;
        yield* replies.became(id, { position: 1, state: "sent", begins: "Here it is" });
        expect([before, during, yield* seen]).toEqual([
          [[], false],
          [["Here"], true],
          [[], true],
        ]);
      }),
    );

    it.effect("gives up what a chat did not take for two days, and nothing else", () =>
      Effect.gen(function* () {
        const { replies } = yield* ChatStore;
        const pier = yield* tied("pier");
        const old = yield* replies.add({ ...replyTo(pier, 1), state: "waiting", text: "old" });
        yield* replies.add({ ...replyTo(pier, 2), state: "sent" });
        yield* passes("36 hours");
        yield* replies.add({ ...replyTo(pier, 3), state: "waiting", text: "new" });
        yield* passes("13 hours");
        const late = (yield* replies.giveUp("Too late")).filter(({ threadId }) => threadId === pier.threadId);
        const again = yield* replies.giveUp("Too late");
        const shown = yield* replies.shown(pier.threadId);
        expect(shown.map(({ state, reason }) => [state, reason])).toEqual([
          ["failed", "Too late"],
          ["sent", null],
          ["waiting", null],
        ]);
        expect(late).toEqual([{ id: old, threadId: pier.threadId, tieId: pier.id }]);
        expect(again).toEqual([]);
      }),
    );

    it.effect("shows what became of each reply last, with what it answers and what it passes on", () =>
      Effect.gen(function* () {
        const { replies } = yield* ChatStore;
        const pier = yield* tied("pier");
        const dock = yield* tied("dock", pier);
        const [one, two] = [yield* markIn(dock.id, "m1"), yield* markIn(dock.id, "m2")];
        const guessed = { mark: one, isSure: false, quote: null };
        yield* replies.add({ ...replyTo(pier, 1), state: "failed", reason: "Away" });
        yield* replies.add({ ...replyTo(pier, 1), state: "sent", answers: guessed });
        const begun = yield* replies.add({ ...replyTo(pier, null, 1), state: "writing", answers: guessed });
        const before = yield* replies.shown(pier.threadId);
        yield* replies.isAnswerIn(begun, "pier/m1");
        yield* replies.became(begun, { state: "waiting", position: 1, text: "Later" });
        const [waiting] = yield* replies.pending(pier.threadId);
        yield* replies.ends(begun, null);
        yield* replies.add({ ...replyTo(pier, 2), state: "refused", reason: "Not there", forwards: [two, one] });
        const shown = yield* replies.shown(pier.threadId);
        const meant = { by: "Anna", connectionId: pier.connectionId, place: "dock" };
        expect(before).toEqual([{ position: 1, nth: 0, state: "sent", reason: null, on: null, forwarded: [] }]);
        expect(waiting).toMatchObject({ place: "pier/m1", text: "Later", answers: { mark: one, isSure: true } });
        expect(shown.slice(1)).toEqual([
          { position: 1, nth: 1, state: "sent", reason: null, on: { ...meant, messageId: "m1" }, forwarded: [] },
          {
            position: 2,
            nth: 0,
            state: "refused",
            reason: "Not there",
            on: null,
            forwarded: [
              { ...meant, messageId: "m2" },
              { ...meant, messageId: "m1" },
            ],
          },
        ]);
      }),
    );

    it.effect("remembers once that a message got no answer", () =>
      Effect.gen(function* () {
        const { replies } = yield* ChatStore;
        const { threadId } = yield* tied("pier");
        yield* replies.addSilence(threadId, "chat:one");
        yield* replies.addSilence(threadId, "chat:one");
        expect(yield* replies.silences(threadId)).toEqual(["chat:one"]);
      }),
    );

    it.effect("has a thread told by one server at a time, for as long as that says so", () =>
      Effect.gen(function* () {
        const { talks } = yield* ChatStore;
        const { threadId } = yield* tied("pier");
        const [one, other] = [crypto.randomUUID(), crypto.randomUUID()];
        const taken = [yield* talks.takeOn(threadId, one), yield* talks.takeOn(threadId, other)];
        yield* passes("20 seconds");
        const isStill = yield* talks.takeOn(threadId, one);
        yield* passes("20 seconds");
        yield* talks.leave(threadId, other);
        const isKept = !(yield* talks.takeOn(threadId, other));
        yield* passes("20 seconds");
        const isLate = yield* talks.takeOn(threadId, other);
        yield* talks.leave(threadId, other);
        const isLeft = yield* talks.takeOn(threadId, one);
        expect(taken).toEqual([true, false]);
        expect({ isStill, isKept, isLate, isLeft }).toEqual({
          isStill: true,
          isKept: true,
          isLate: true,
          isLeft: true,
        });
      }),
    );

    it.effect("knows which threads have something to be told, and up to where they were", () =>
      Effect.gen(function* () {
        const { talks, ties, replies } = yield* ChatStore;
        const pier = yield* tied("pier");
        const { threadId, connectionId } = pier;
        const elsewhere = yield* tied("dock");
        const quiet = [yield* untoldOf(threadId), yield* untoldOf(threadId, true)];
        yield* ties.awaits(pier.id, "chat:one", (yield* written("one")).message);
        const awaited = yield* untoldOf(threadId);
        yield* ties.answered(pier.id, "chat:one");
        // It was said to a place that goes to another thread by now.
        const reply = yield* replies.add({ ...replyTo({ ...elsewhere, threadId }, 1), state: "waiting", text: "Late" });
        const waiting = yield* untoldOf(threadId);
        yield* talks.takeOn(threadId, crypto.randomUUID());
        const told = yield* untoldOf(threadId);
        yield* passes("49 hours");
        const old = [yield* untoldOf(threadId), yield* untoldOf(threadId, true)];
        yield* replies.remove(reply);
        const cursor = { branchId: BranchId.make(crypto.randomUUID()), position: 7 };
        yield* talks.told(threadId, cursor, TURN);
        yield* talks.add(threadId, null);
        expect(quiet).toEqual([undefined, [connectionId]]);
        expect(awaited).toEqual([connectionId]);
        expect(new Set(waiting)).toEqual(new Set([connectionId, elsewhere.connectionId]));
        expect(told).toBeUndefined();
        expect(old).toEqual([undefined, undefined]);
        expect(yield* talks.get(threadId)).toEqual({ cursor, turn: TURN });
        expect(yield* talks.get(elsewhere.threadId)).toEqual({ cursor: null, turn: null });
      }),
    );

    it.effect("knows of the bot's own messages which nobody has written down, and takes none for one that may be", () =>
      Effect.gen(function* () {
        const { asks, replies, written: stands } = yield* ChatStore;
        const pier = yield* tied("pier");
        const { connectionId, threadId } = pier;
        const all = ["said", "posted", "asked", "stray"];
        const unknown = stands.unknown(connectionId, "pier", all);
        const before = yield* unknown;
        yield* stands.add(connectionId, "pier", ["said"]);
        yield* stands.add(connectionId, "pier", ["said"]);
        yield* replies.posted(yield* replies.add({ ...replyTo(pier, 1), state: "writing" }), ["posted"]);
        const requestId = RequestId.make(crypto.randomUUID());
        yield* asks.take({ requestId, connectionId, threadId, place: "pier" });
        const whileAsking = yield* unknown;
        yield* asks.posted(requestId, "asked");
        const after = yield* unknown;
        const elsewhere = yield* stands.unknown(connectionId, "dock", ["said"]);
        const among = yield* stands.among(connectionId, "pier", all);
        yield* passes("31 days");
        yield* stands.forgetOld;
        expect(before).toEqual(all);
        expect([whileAsking, after, elsewhere]).toEqual([[], ["stray"], ["said"]]);
        expect(among).toEqual(new Set(["said"]));
        expect(yield* stands.among(connectionId, "pier", all)).toEqual(new Set());
      }),
    );

    it.effect("has a request asked by one server, and by another where that did not get to it", () =>
      Effect.gen(function* () {
        const { asks } = yield* ChatStore;
        const { connectionId, threadId } = yield* tied("pier");
        const requestId = RequestId.make(crypto.randomUUID());
        const take = (place: string) => asks.take({ requestId, connectionId, threadId, place });
        const taken = [yield* take("before"), yield* take("before")];
        yield* passes("61 seconds");
        const again = yield* take("now");
        yield* asks.posted(requestId, "m1");
        yield* passes("61 seconds");
        const isDone = !(yield* take("later"));
        const stored = yield* asks.get(requestId, connectionId);
        const isOpen = (yield* asks.open).some((one) => one.requestId === requestId);
        const ended = [yield* asks.end(requestId), yield* asks.end(requestId)];
        const isOver = (yield* asks.open).every((one) => one.requestId !== requestId);
        expect({ taken, again, isDone, ended }).toEqual({
          taken: [true, false],
          again: true,
          isDone: true,
          ended: [true, false],
        });
        expect(stored).toMatchObject({ place: "now", messageId: "m1" });
        expect([isOpen, isOver]).toEqual([true, true]);
        expect(yield* asks.get(requestId, newConnection())).toBeUndefined();
      }),
    );

    it.effect("knows where a place was handed on to, and whether it still goes there", () =>
      Effect.gen(function* () {
        const { moves, ties } = yield* ChatStore;
        const pier = yield* tied("pier");
        const { threadId: toId } = yield* tied("other");
        const move = { tieId: pier.id, fromId: pier.threadId, toId, name: "pier", isWhole: true };
        const id = yield* moves.add(`call ${pier.id}`, { ...move, message: `m1 ${pier.id}` });
        const early = yield* moves.isLast(id);
        yield* ties.move(pier.id, { threadId: toId, name: "slip" });
        const late = yield* moves.isLast(id);
        const part = { ...move, name: "crane", isWhole: false, message: `m2 ${pier.id}` };
        yield* moves.add(`part ${pier.id}`, part);
        const handedOn = yield* Effect.forEach(["pier", "crane", "slip"], (name) =>
          moves.hasHandedOn(pier.threadId, name),
        );
        const isMoved = [yield* moves.isLast(id), yield* moves.hasMoved(`m1 ${pier.id}`), yield* moves.hasMoved("m1")];
        const names = yield* moves.namesFrom(pier.threadId);
        yield* moves.setBack(id);
        const again = yield* Effect.exit(moves.add(`call ${pier.id}`, { ...move, message: "m3" }));
        expect([early, late]).toEqual([false, true]);
        expect(handedOn).toEqual([true, false, false]);
        // Another move of the same place came after it.
        expect(isMoved).toEqual([false, true, false]);
        expect(names).toEqual([{ name: "pier", called: "#pier", tieId: pier.id }]);
        expect(yield* moves.hasHandedOn(pier.threadId, "pier")).toBe(false);
        expect(yield* moves.by(`call ${pier.id}`)).toMatchObject({ id, tieId: pier.id, toId });
        expect(again._tag).toBe("Failure");
      }),
    );

    it.effect("knows what an answer to a line of Loft is about, and lets one be written back to once", () =>
      Effect.gen(function* () {
        const { lines } = yield* ChatStore;
        const ground = yield* ChatGround;
        const [id, threadId, other] = [newConnection(), yield* ground.thread, yield* ground.thread];
        const who = { service: "quay", place: "harbour", id: "u-gil", name: "Gil" };
        const turnedAway = { who, place: "quay:pier/m1", called: "#Pier", text: "When do you open?" };
        yield* lines.add(id, { messageId: "l1", words: "It failed." });
        yield* lines.add(id, { messageId: "l2", words: "Gil wrote to me", turnedAway });
        // A server that does it twice changes nothing.
        yield* lines.add(id, { messageId: "l2", words: "Another" });
        expect(yield* lines.among(id, ["m1", "l2", "l1"])).toEqual({ messageId: "l2", words: "Gil wrote to me" });
        expect(yield* lines.among(id, ["l1"])).toEqual({ messageId: "l1", words: "It failed." });
        expect([yield* lines.among(id, ["m1"]), yield* lines.among(id, [])]).toEqual([undefined, undefined]);
        expect(yield* lines.among(newConnection(), ["l2"])).toBeUndefined();

        const ago = (yield* ground.now) - 10 * MINUTE;
        expect([yield* lines.isTold(id, "u-gil", ago), yield* lines.isTold(id, "u-anna", ago)]).toEqual([true, false]);
        const [away, ...more] = yield* lines.tellAway(id, threadId);
        expect(more).toEqual([]);
        expect(away).toMatchObject({ connectionId: id, ...turnedAway });
        expect(yield* lines.tellAway(id, other)).toEqual([]);
        const name = away?.id ?? "";
        expect(yield* lines.away(threadId, name)).toEqual(away);
        expect([yield* lines.away(other, name), yield* lines.away(threadId, "x")]).toEqual([undefined, undefined]);
        const line = yield* Effect.orDie(Effect.fromNullishOr(away));
        expect([yield* lines.takeAnswer(line.id), yield* lines.takeAnswer(line.id)]).toEqual([true, false]);
        expect(yield* lines.isTold(id, "u-gil", ago)).toBe(false);
        yield* lines.giveBack(line.id);
        expect(yield* lines.takeAnswer(line.id)).toBe(true);
        yield* passes("31 days");
        yield* lines.forgetOld;
        expect(yield* lines.among(id, ["l2"])).toBeUndefined();
      }),
    );

    it.effect("hands on each message once, and what is reported at a time together", () =>
      Effect.gen(function* () {
        const { reports, ties } = yield* ChatStore;
        const ground = yield* ChatGround;
        const pier = yield* tied("pier");
        const other = yield* ground.thread;
        const projectId = yield* ground.projectOf(other);
        const partOf = (summary: string, ...ids: ReadonlyArray<string>) => ({
          connectionId: pier.connectionId,
          channel: "quay:pier",
          summary,
          messages: ids.map((messageId) => ({ place: pier.place, messageId })),
        });
        const isMine = ({ tieId }: { readonly tieId: TieId }) => tieId === pier.id;
        const id = yield* reports.add({ tieId: pier.id, projectId, title: "Stuck" });
        yield* reports.addPart(id, partOf("First", "m1", "m2"));
        yield* reports.addPart(id, partOf("More", "m3"));
        const twice = yield* Effect.exit(reports.addPart(id, partOf("Again", "m2")));
        expect(twice._tag).toBe("Failure");
        expect(yield* reports.handed(pier.connectionId, "quay:pier", ["m1", "m3", "m4"])).toEqual(
          new Set(["m1", "m3"]),
        );
        expect(yield* reports.handed(newConnection(), "quay:pier", ["m1"])).toEqual(new Set());
        expect((yield* reports.due).filter(isMine)).toMatchObject([{ id, threadId: null, title: "Stuck", tries: 0 }]);

        // It waits, and is not looked at before its time.
        yield* reports.later(id);
        expect((yield* reports.due).filter(isMine)).toEqual([]);
        expect(yield* reports.nextAt).toBeDefined();
        yield* passes("2 minutes");
        expect((yield* reports.due).filter(isMine)).toMatchObject([{ id, tries: 1 }]);
        expect(yield* reports.unsent(id)).toMatchObject({
          part: 1,
          summary: "First",
          messages: [{ messageId: "m1" }, { messageId: "m2" }],
        });
        expect((yield* reports.open).filter(isMine)).toEqual([]);
        yield* reports.sent(id, 1, other);
        expect(yield* reports.unsent(id)).toMatchObject({ part: 2, summary: "More" });
        yield* reports.drop(id, 2);
        expect(yield* reports.unsent(id)).toBeUndefined();
        expect((yield* reports.due).filter(isMine)).toEqual([]);
        expect(yield* reports.handed(pier.connectionId, "quay:pier", ["m3"])).toEqual(new Set());

        // Each state is told once, until there is more of it.
        expect(yield* reports.ofThread(other)).toMatchObject({ id, state: "working" });
        expect([yield* ties.hasReport(other), yield* ties.hasReport(pier.threadId)]).toEqual([true, false]);
        // One that has a report is in no chat for that.
        expect([(yield* ties.ofThread(other)).length, (yield* ties.ofThread(pier.threadId)).length]).toEqual([0, 1]);
        expect([yield* reports.tells(id, "asks"), yield* reports.tells(id, "asks")]).toEqual([1, undefined]);
        expect(yield* reports.tells(id, "over")).toBe(2);
        expect((yield* reports.open).filter(isMine)).toEqual([]);
        yield* reports.addPart(id, partOf("Yet more", "m5"));
        expect((yield* reports.open).filter(isMine)).toMatchObject([{ id, state: "working" }]);
      }),
    );

    it.effect("forgets a report that could not go anywhere, so that it may be handed on anew", () =>
      Effect.gen(function* () {
        const { reports } = yield* ChatStore;
        const ground = yield* ChatGround;
        const dock = yield* tied("dock");
        const projectId = yield* ground.projectOf(dock.threadId);
        const id = yield* reports.add({ tieId: dock.id, projectId, title: "Dark" });
        const messages = [{ place: dock.place, messageId: "m1" }];
        yield* reports.addPart(id, {
          connectionId: dock.connectionId,
          channel: "quay:dock",
          summary: "Dark",
          messages,
        });
        expect(yield* reports.ofTie(dock.id)).toMatchObject({ id });
        yield* reports.drop(id, 1);
        expect(yield* reports.ofTie(dock.id)).toBeUndefined();
        expect(yield* reports.lock(id)).toBeUndefined();
      }),
    );

    it.effect("links one account, by a code that is good for a while and once", () =>
      Effect.gen(function* () {
        const { owners } = yield* ChatStore;
        const { now } = yield* ChatGround;
        const id = newConnection();
        yield* owners.setCode(id, "first", (yield* now) + 5 * MINUTE);
        yield* owners.countWrong(id);
        const wrong = yield* owners.lockCode(id);
        yield* owners.setCode(id, "second", (yield* now) + 5 * MINUTE);
        const fresh = yield* owners.lockCode(id);
        yield* passes("6 minutes");
        const late = yield* owners.lockCode(id);
        yield* owners.setCode(id, "third", (yield* now) + 5 * MINUTE);
        yield* owners.set(id, { userId: "u-me", name: "Mira" }, "direct");
        const used = yield* owners.lockCode(id);
        yield* owners.setDirect(id, "u-anna", "of Anna");
        const kept = yield* owners.of(id);
        yield* owners.setDirect(id, "u-me", "another");
        const all = (yield* owners.all).filter(({ connectionId }) => connectionId === id);
        yield* owners.remove(id);
        expect(wrong).toEqual({ code: "first", wrong: 1 });
        expect(fresh).toEqual({ code: "second", wrong: 0 });
        expect([late, used]).toEqual([undefined, undefined]);
        expect(kept).toMatchObject({ userId: "u-me", direct: "direct" });
        expect(all).toMatchObject([{ direct: "another" }]);
        expect(yield* owners.of(id)).toBeUndefined();
      }),
    );

    it.effect("begins a bundle with its first message, and ends it once", () =>
      Effect.gen(function* () {
        const { bundles } = yield* ChatStore;
        const id = newConnection();
        const ofThis = Effect.map(bundles.due, (all) => all.filter(({ connectionId }) => connectionId === id));
        yield* bundles.add(id, "calm", (yield* written("first", 3)).message, 10);
        yield* bundles.add(id, "loud", (yield* written("first", 3)).message, 10);
        yield* bundles.add(id, "loud", (yield* written("second", 1)).message, 10);
        yield* bundles.add(id, "loud", (yield* written("earlier", 5)).message, 10);
        const early = yield* ofThis;
        yield* passes("11 minutes");
        const all = yield* ofThis;
        const [due, calm] = ["loud", "calm"].map((name) => all.find(({ place }) => place === name));
        yield* bundles.end(id, { place: "calm", firstId: "first" });
        yield* bundles.later(id, "loud");
        const meanwhile = yield* ofThis;
        yield* passes("61 seconds");
        const [again] = yield* ofThis;
        const ended = [
          yield* bundles.end(id, { place: "loud", firstId: "second" }),
          yield* bundles.end(id, { place: "loud", firstId: "first" }),
          yield* bundles.end(id, { place: "loud", firstId: "first" }),
        ];
        expect([early, meanwhile]).toEqual([[], []]);
        expect(due).toMatchObject({ firstId: "first", tries: 0 });
        // One that was written earlier was heard later.
        expect(Math.round(((calm?.firstAt ?? 0) - (due?.firstAt ?? 0)) / MINUTE)).toBe(2);
        expect(again).toMatchObject({ firstId: "first", tries: 1 });
        expect(ended).toEqual([false, true, false]);
      }),
    );

    it.effect("has a bundle go in with a message once, and begin anew behind it with what is said next", () =>
      Effect.gen(function* () {
        const { bundles } = yield* ChatStore;
        const id = newConnection();
        yield* bundles.add(id, "loud", (yield* written("first", 3)).message, 10);
        const first = yield* Effect.flatMap(bundles.at(id, "loud"), Effect.fromNullishOr);
        const { message } = yield* written("mention", 2);
        yield* bundles.add(id, "of then", message, 60);
        const taken = [yield* bundles.goesWith(first, message, 10), yield* bundles.goesWith(first, message, 10)];
        const behind = yield* bundles.at(id, "loud");
        yield* passes("8 minutes");
        // Its time is counted from what is said then, and what came at the same moment as the message is not lost.
        yield* bundles.add(id, "loud", (yield* written("next", 0)).message, 10);
        yield* passes("8 minutes");
        const early = (yield* bundles.due).filter(({ connectionId }) => connectionId === id);
        const next = yield* bundles.at(id, "loud");
        const since = (yield* bundles.at(id, "of then"))?.firstAt;
        yield* passes("3 minutes");
        const due = (yield* bundles.due).filter(({ connectionId }) => connectionId === id);
        expect(yield* bundles.at(id, "calm")).toBeUndefined();
        expect(taken).toEqual([true, false]);
        expect(behind?.firstId).not.toBe("first");
        expect(early).toEqual([]);
        expect(next).toMatchObject({ firstId: "next", firstAt: since });
        expect(due).toMatchObject([{ firstId: "next", tries: 0 }]);
      }),
    );

    it.effect("knows who has written in a place, and nobody of another one", () =>
      Effect.gen(function* () {
        const { marks } = yield* ChatStore;
        const pier = yield* tied("pier");
        const { connectionId } = pier;
        const dock = yield* tied("dock", { connectionId });
        yield* markIn(pier.id, "m1");
        expect(yield* marks.hasWritten(connectionId, ["pier"], "u-anna")).toBe(true);
        expect(yield* marks.hasWritten(connectionId, [dock.place, "pier"], "u-anna")).toBe(true);
        expect(yield* marks.hasWritten(connectionId, [dock.place], "u-anna")).toBe(false);
        expect(yield* marks.hasWritten(connectionId, ["pier"], "u-gil")).toBe(false);
        expect(yield* marks.hasWritten(newConnection(), ["pier"], "u-anna")).toBe(false);
      }),
    );

    it.effect("knows whether only bots have written in a channel, and since when", () =>
      Effect.gen(function* () {
        const { marks, messages } = yield* ChatStore;
        const pier = yield* tied("pier");
        const { connectionId } = pier;
        const says = Effect.fnUntraced(function* (key: string, isBot: boolean) {
          const { message } = yield* written(key);
          const heardId = yield* messages.rowOf(connectionId, key, message);
          const who = { service: "quay", place: "harbour", id: isBot ? "u-ci" : "u-anna", ...(isBot ? { isBot } : {}) };
          yield* messages.setAsker(heardId, { who, levels: ["ask"] });
          yield* markIn(pier.id, key, heardId);
        });
        const { now } = yield* ChatGround;
        const are = (most: number, seconds = 3600, channel = "pier") =>
          Effect.flatMap(now, (time) => marks.areOfBots(connectionId, channel, most, time - seconds * 1000));
        yield* says("one", true);
        const early = [yield* are(1), yield* are(2)];
        yield* says("two", false);
        yield* says("three", true);
        yield* passes("1 minute");
        yield* says("four", true);
        expect(early).toEqual([true, false]);
        expect([yield* are(2), yield* are(3), yield* are(2, 30)]).toEqual([true, false, false]);
        expect(yield* are(1, 3600, "dock")).toBe(false);
      }),
    );

    it.effect("knows which messages of a channel a thread was told of, wherever there", () =>
      Effect.gen(function* () {
        const { marks } = yield* ChatStore;
        const pier = yield* tied("pier");
        const other = yield* tied("dock");
        yield* markIn(pier.id, "m1");
        yield* markIn(other.id, "m2");
        const { connectionId, place: channel, threadId } = pier;
        const at = { connectionId, channel, threadId };
        expect([...(yield* marks.toldIn(at, ["m1", "m2", "m3"]))]).toEqual(["m1"]);
        expect((yield* marks.toldIn({ ...at, threadId: other.threadId }, ["m1"])).size).toBe(0);
        expect((yield* marks.toldIn({ ...at, channel: "elsewhere" }, ["m1"])).size).toBe(0);
      }),
    );

    it.effect("asks of a group once, and anew after it was gone", () =>
      Effect.gen(function* () {
        const { groups } = yield* ChatStore;
        const id = newConnection();
        yield* groups.isThere(id, "b", "Slip");
        yield* groups.isThere(id, "a", "Yard");
        yield* groups.isThere(id, "b", "Crew");
        const taken = [yield* groups.takeAsking(id, "b"), yield* groups.takeAsking(id, "b")];
        yield* passes("61 seconds");
        const isTakenAgain = yield* groups.takeAsking(id, "b");
        yield* groups.asked(id, "b", "m1");
        yield* passes("61 seconds");
        const isAsked = !(yield* groups.takeAsking(id, "b"));
        const all = yield* groups.of(id);
        const ended = [yield* groups.endAsking(id, "b"), yield* groups.endAsking(id, "b")];
        yield* groups.isGone(id, "b");
        yield* groups.isThere(id, "b", "Crew");
        const isAskedAnew = yield* groups.takeAsking(id, "b");
        expect(taken).toEqual([true, false]);
        expect([isTakenAgain, isAsked, isAskedAnew]).toEqual([true, true, true]);
        expect(all).toEqual([
          { place: "b", name: "Crew", messageId: "m1" },
          { place: "a", name: "Yard", messageId: null },
        ]);
        expect(ended).toEqual([true, false]);
      }),
    );

    it.effect("has one rule for each that it is about, and knows last whoever wrote first", () =>
      Effect.gen(function* () {
        const { rules } = yield* ChatStore;
        const [id, other] = [newConnection(), newConnection()];
        const pier = { _tag: "Place", place: "pier" } as const;
        const anna = { _tag: "Person", userId: "u-anna" } as const;
        yield* rules.set(id, { about: pier, says: { hears: "everything" } });
        yield* rules.set(id, { about: anna, says: { may: "nothing" } });
        yield* rules.set(id, { about: pier, says: { hears: "nothing" } });
        yield* rules.set(other, { about: pier, says: { hears: "mentions" } });
        const said = yield* rules.of(id);
        yield* rules.set(id, { about: pier, says: {} });
        yield* rules.know(id, { about: pier, name: "#pier", kind: null });
        yield* passes("1 minute");
        yield* rules.know(id, { about: anna, name: "Anna", kind: "member" });
        yield* passes("1 minute");
        yield* rules.know(id, { about: pier, name: "#pier", kind: null });
        const known = yield* rules.known(id);
        yield* rules.know(id, { about: pier, name: "#jetty", kind: null });
        const renamed = yield* rules.known(id);
        expect(said).toEqual([
          { about: pier, says: { hears: "nothing" } },
          { about: anna, says: { may: "nothing" } },
        ]);
        expect(yield* rules.of(id)).toEqual([{ about: anna, says: { may: "nothing" } }]);
        // What is the same is not written again within a day.
        expect(known.map(({ name }) => name)).toEqual(["Anna", "#pier"]);
        expect(renamed.map(({ name }) => name)).toEqual(["#jetty", "Anna"]);
      }),
    );

    it.effect("keeps older names available to the rule editor beyond the recent list", () =>
      Effect.gen(function* () {
        const { rules } = yield* ChatStore;
        const id = newConnection();
        for (let index = 0; index < 201; index++) {
          const userId = `visitor-${index}`;
          yield* rules.know(id, { about: { _tag: "Person", userId }, name: userId, kind: "guest" });
        }
        expect(yield* rules.known(id)).toHaveLength(200);
        expect(yield* rules.known(id, "all")).toHaveLength(201);
      }),
    );

    it.effect("gives a message its new words until a thread has it, and has nobody take the old ones for it", () =>
      Effect.gen(function* () {
        const { messages, ties } = yield* ChatStore;
        const id = newConnection();
        const tieId = yield* ties.newId;
        const ofThis = Effect.map(messages.waiting, (all) => all.filter(({ connectionId }) => connectionId === id));
        yield* messages.keep(id, "one", yield* written("one"));
        const [before] = yield* ofThis;
        const isReworded = yield* messages.reword(id, "one", yield* written("other"));
        const [after] = yield* ofThis;
        const isOld = yield* messages.lock(before ?? { id: "", version: 0 });
        const isNew = yield* messages.lock(after ?? { id: "", version: 0 });
        yield* messages.done(after?.id ?? "");
        const isTooLate = yield* messages.reword(id, "one", yield* written("third"));
        // It comes again then, and until that is taken too, a change is one of that.
        yield* messages.keep(id, againKey("one", "9"), yield* written("fourth"), tieId);
        const isAgain = yield* messages.reword(id, "one", yield* written("fifth"));
        const again = yield* ofThis;
        const isDropped = yield* messages.drop(id, "one");
        expect([isReworded, isOld, isNew, isTooLate, isAgain, isDropped]).toEqual([
          true,
          false,
          true,
          false,
          true,
          true,
        ]);
        expect([after?.event.message.text, after?.again]).toEqual(["Said in other", null]);
        expect(again.map(({ event, again: tie }) => [event.message.text, tie])).toEqual([["Said in fifth", tieId]]);
        expect(yield* ofThis).toEqual([]);
        expect(yield* messages.drop(id, "one")).toBe(false);
      }),
    );

    it.effect("knows how a message reads now that an agent had with other words, until it has that as a message", () =>
      Effect.gen(function* () {
        const { marks } = yield* ChatStore;
        const pier = yield* tied("pier");
        const [one, two, three] = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
        const first = yield* markIn(pier.id, "m1", one);
        yield* markIn(pier.id, "m2", two);
        yield* markIn(pier.id, "quoted");
        const found = yield* marks.saidIn(pier.connectionId, "pier", "m1");
        const isQuoted = yield* marks.saidIn(pier.connectionId, "pier", "quoted");
        const isElsewhere = yield* marks.saidIn(pier.connectionId, "dock", "m1");
        yield* marks.changed(pier.id, one, "At seven");
        yield* passes("1 minute");
        yield* marks.changed(pier.id, two, "At eight");
        const changed = yield* marks.changedIn(pier.threadId);
        // It is quoted once more, and then it comes again.
        yield* markIn(pier.id, "m2");
        yield* markIn(pier.id, "m1", three);
        expect(found).toEqual({ tieId: pier.id, heardId: one });
        expect([isQuoted, isElsewhere]).toEqual([undefined, undefined]);
        expect(changed.map(({ words }) => words)).toEqual(["At eight", "At seven"]);
        expect(changed[1]).toEqual({ id: first.id, called: "#pier", tieId: pier.id, heardId: one, words: "At seven" });
        expect((yield* marks.changedIn(pier.threadId)).map(({ words }) => words)).toEqual(["At eight"]);
      }),
    );

    it.effect("knows what people have put on what a thread has written, each once, and until it is taken back", () =>
      Effect.gen(function* () {
        const { replies, reactions } = yield* ChatStore;
        const pier = yield* tied("pier");
        const id = yield* replies.add({ ...replyTo(pier, 1), state: "sent" });
        yield* replies.posted(id, ["m1", "m2"]);
        const found = yield* replies.withPosted(pier.connectionId, "pier", "m2");
        const others = [
          yield* replies.withPosted(pier.connectionId, "pier", "m3"),
          yield* replies.withPosted(pier.connectionId, "dock", "m2"),
          yield* replies.withPosted(newConnection(), "pier", "m2"),
        ];
        const one = { replyId: id, messageId: "m2", userId: "u-anna", emoji: "👍" };
        const anna = { name: "Anna", words: "At six" };
        yield* reactions.add(one, anna);
        yield* reactions.add(one, anna);
        yield* reactions.add({ ...one, userId: "u-me", emoji: "🎉" }, { name: null, words: "At six" });
        const both = yield* reactions.ofThread(pier.threadId);
        yield* reactions.remove(one);
        expect(found).toEqual({ id, place: "pier" });
        expect(others).toEqual([undefined, undefined, undefined]);
        expect(both).toEqual([
          { replyId: id, messageId: "m2", emoji: "👍", ...anna, called: "#pier" },
          { replyId: id, messageId: "m2", emoji: "🎉", name: null, words: "At six", called: "#pier" },
        ]);
        expect((yield* reactions.ofThread(pier.threadId)).map(({ emoji }) => emoji)).toEqual(["🎉"]);
      }),
    );

    it.effect("keeps a reaction that waits, and what a place was answered last", () =>
      Effect.gen(function* () {
        const { replies, ties } = yield* ChatStore;
        const pier = yield* tied("pier");
        const mark = yield* markIn(pier.id, "m1");
        const reaction = { emoji: "👍", isBack: false };
        const answers = { mark, isSure: true, quote: null };
        yield* replies.add({ ...replyTo(pier, 1), state: "waiting", text: "", answers, reaction });
        yield* replies.add({ ...replyTo(pier, 1, 1), state: "waiting", text: "Six" });
        const pending = yield* replies.pending(pier.threadId);
        yield* ties.reached(pier.id, "chat:one", 1);
        yield* ties.pays(pier.id, 1);
        expect(pending.map((one) => [one.reaction, one.answers?.mark.messageId])).toEqual([
          [reaction, "m1"],
          [null, undefined],
        ]);
        expect(yield* ties.get(pier.id)).toMatchObject({ owes: null, reached: "chat:one", paid: "chat:one" });
      }),
    );

    it.effect("remembers what was made for a workspace", () =>
      Effect.gen(function* () {
        const { workspaces } = yield* ChatStore;
        const ground = yield* ChatGround;
        const id = newConnection();
        const threadId = yield* ground.thread;
        const projectId = yield* ground.projectOf(threadId);
        const before = yield* workspaces.lock(id);
        yield* workspaces.setProject(id, projectId);
        yield* workspaces.setInbox(id, threadId);
        expect(before).toEqual({ projectId: null, inboxId: null });
        expect(yield* workspaces.lock(id)).toEqual({ projectId, inboxId: threadId });
      }),
    );

    describe("a channel that has another ID", () => {
      it.effect("has all that it had by that, and what is of another one stays", () =>
        Effect.gen(function* () {
          const { bundles, channels, marks, messages, openings, replies, ties, rules } = yield* ChatStore;
          const old = yield* tied(placeAt("old"));
          const { connectionId, threadId } = old;
          const other = yield* tied(placeAt("other"), { connectionId });
          const chain = yield* ties.newId;
          const { message } = yield* written("m2");
          yield* ties.add(
            chain,
            {
              connectionId,
              place: placeAt("old/m2"),
              channel: placeAt("old"),
              threadId,
              name: "below",
              called: "#old",
            },
            message,
          );
          const mark = yield* markIn(old.id, "m1", crypto.randomUUID());
          yield* markIn(other.id, "m1");
          const answer = yield* replies.add({
            ...replyTo(old, 1),
            state: "sent",
            answers: { mark, isSure: true, quote: null },
          });
          yield* replies.posted(answer, ["m3", "m4"]);
          yield* bundles.add(connectionId, placeAt("old"), (yield* written("m5", 7)).message, 10);
          yield* openings.add(connectionId, placeAt("old"), threadId);
          const heard = yield* written("m6");
          const from = { ...heard, thread: quayAt("old/m2") };
          yield* messages.keep(connectionId, "m6", {
            ...from,
            message: { ...heard.message, thread: from.thread, replyTo: { messageId: "m2" } },
          });
          yield* rules.know(connectionId, { about: { _tag: "Place", place: placeAt("old") }, name: "Old", kind: null });
          const all = yield* channels.all(connectionId);

          yield* channels.rename(connectionId, renaming());
          // It comes twice, and by several servers.
          yield* channels.rename(connectionId, renaming());

          expect(all.toSorted()).toEqual([placeAt("old"), placeAt("other")]);
          expect((yield* channels.all(connectionId)).toSorted()).toEqual([placeAt("new"), placeAt("other")]);
          expect(yield* ties.at(connectionId, placeAt("old"))).toBeUndefined();
          expect(yield* ties.at(connectionId, placeAt("new"))).toMatchObject({
            id: old.id,
            threadId,
            channel: placeAt("new"),
            lastId: beforeNow(`first in ${placeAt("old")}`),
          });
          expect(yield* ties.at(connectionId, placeAt("new/before-m2"))).toMatchObject({
            id: chain,
            channel: placeAt("new"),
            lastId: beforeNow("m2"),
          });
          expect(yield* ties.at(connectionId, placeAt("other"))).toMatchObject({ id: other.id });
          expect((yield* marks.saidIn(connectionId, placeAt("new"), beforeNow("m1")))?.tieId).toBe(old.id);
          // The first message by the new ID may be called as one was by the old one.
          expect(yield* marks.saidIn(connectionId, placeAt("new"), "m1")).toBeUndefined();
          expect(yield* replies.withPosted(connectionId, placeAt("new"), beforeNow("m4"))).toEqual({
            id: answer,
            place: placeAt("new"),
          });
          expect(yield* replies.withPosted(connectionId, placeAt("new"), "m4")).toBeUndefined();
          expect(yield* bundles.at(connectionId, placeAt("old"))).toBeUndefined();
          expect(yield* bundles.at(connectionId, placeAt("new"))).toMatchObject({ firstId: beforeNow("m5") });
          expect(yield* openings.at(connectionId, placeAt("new"))).toBe(threadId);
          const waiting = (yield* messages.waiting).find((one) => one.connectionId === connectionId);
          expect(waiting?.event).toMatchObject({
            thread: { id: "new/before-m2" },
            message: { id: beforeNow("m6"), thread: { id: "new/before-m2" }, replyTo: { messageId: beforeNow("m2") } },
          });
        }),
      );

      it.effect("goes on in the older thread where it has a newer one by now, which stays below what it had last", () =>
        Effect.gen(function* () {
          const { bundles, channels, ties } = yield* ChatStore;
          const old = yield* tied(placeAt("old"), { minutesAgo: 60 });
          const { connectionId } = old;
          const newer = yield* tied(placeAt("new"), { connectionId, minutesAgo: 5 });
          yield* bundles.add(connectionId, placeAt("old"), (yield* written("m5", 70)).message, 10);
          yield* bundles.add(connectionId, placeAt("new"), (yield* written("n1", 3)).message, 10);
          const { firstAt } = (yield* bundles.at(connectionId, placeAt("old"))) ?? {};
          yield* channels.rename(connectionId, renaming("new/n1"));
          expect(yield* ties.at(connectionId, placeAt("new"))).toMatchObject({
            id: old.id,
            threadId: old.threadId,
            lastId: `first in ${placeAt("new")}`,
          });
          expect(yield* ties.at(connectionId, placeAt("new/n1"))).toMatchObject({
            id: newer.id,
            threadId: newer.threadId,
            channel: placeAt("new"),
          });
          expect(yield* bundles.at(connectionId, placeAt("new"))).toMatchObject({ firstId: "n1", firstAt });
          expect((yield* ties.since(connectionId, 1)).map(({ id }) => id)).toEqual(
            expect.arrayContaining([old.id, newer.id]),
          );
        }),
      );

      it.effect("has a thread that may write first there once, also where the new one had it too", () =>
        Effect.gen(function* () {
          const { channels, ties } = yield* ChatStore;
          const { connectionId, threadId } = yield* tied(placeAt("pier"));
          const first = (channel: string) =>
            ties.addFirst({ connectionId, channel: placeAt(channel), threadId, name: channel, called: `#${channel}` });
          yield* first("old");
          yield* first("new");
          yield* channels.rename(connectionId, renaming());
          const all = (yield* ties.ofThread(threadId)).filter(({ isFirst }) => isFirst);
          expect(all.filter(({ place }) => place === placeAt("new"))).toHaveLength(1);
        }),
      );
    });
  });
};
