import { passing, waitForSome, waitUntil } from "@loft/domain/testing/waiting";
import type { ThreadId } from "@loft/domain/Thread";
import * as ChatThread from "effect/chat/ChatThread";
import * as Effect from "effect/Effect";

import { ConnectionId } from "../src/contract/Chat.ts";
import { makeQuay, QUAY } from "../src/testing/quay.ts";
import type { Quay, QuayOptions } from "../src/testing/quay.ts";
import { idOf, makeChatHost, reply } from "./chatHost.ts";
import type { ChatHost, Served } from "./chatHost.ts";

// What people and agents do in a chat, step by step.

/** What the bot has said in a place, as it stands there now. */
export const saidIn = (quay: Quay, place: ChatThread.ChatThread) =>
  Effect.map(quay.chat.messages(place), (all) => all.filter(({ author }) => author.isSelf));
export const textsIn = (quay: Quay, place: ChatThread.ChatThread) =>
  Effect.map(saidIn(quay, place), (all) => all.map(({ text }) => text));
/** Once so many are there, and the thread has nothing more to tell. */
export const said = (chat: ChatHost, quay: Quay, place: ChatThread.ChatThread, count: number) =>
  Effect.gen(function* () {
    const texts = yield* textsIn(quay, place);
    const isLeft = (yield* chat.store.talks.untold(false)).length > 0;
    return texts.length >= count && !isLeft ? texts : undefined;
  }).pipe(Effect.orDie, passing("1 second"), waitForSome(`${count} answers`));

/**
 * Once a server is done with a place: nobody waits there, and nothing is being written. After one that died that takes a
 * while, as the thread is that server's for so long.
 */
export const doneWith = (chat: ChatHost, place: ChatThread.ChatThread) =>
  chat.store.ties.at(QUAY, ChatThread.toString(place)).pipe(
    Effect.orDie,
    passing("1 second"),
    waitUntil(
      "nothing to be left to tell",
      (tie) => tie !== undefined && tie.awaited === null && tie.owes === null && !tie.isWriting,
    ),
  );

/** The chat with one service, whose owner is linked. */
export const linked = Effect.fnUntraced(function* (options?: QuayOptions, ...others: ReadonlyArray<Served>) {
  const quay = yield* makeQuay(options);
  const chat = yield* makeChatHost({ quay }, ...others);
  const direct = yield* chat.link(quay);
  return { quay, chat, direct };
});
/** Somebody begins to talk to an agent in a channel, which has not answered yet. */
export const begin = Effect.fnUntraced(function* (
  chat: ChatHost,
  quay: Quay,
  channel: string,
  text: string,
  by?: string,
) {
  const id = ConnectionId.make(`${quay.chat.platform}:harbour`);
  const at = yield* quay.channelNamed(channel);
  const event = yield* quay.says(at, text, { mentionsSelf: true, ...(by === undefined ? {} : { by }) });
  const place = ChatThread.make(quay.chat.platform, `${at.id}/${idOf(event)}`);
  const threadId = yield* chat.heardBy(text);
  const { name } = yield* chat.tieAt(id, place);
  return { place, threadId, name, messageId: idOf(event) };
});
/** Another place of the same thread, where somebody has asked and was answered. */
export const also = Effect.fnUntraced(function* (
  chat: ChatHost,
  quay: Quay,
  threadId: ThreadId,
  channel: string,
  id: ConnectionId = QUAY,
) {
  yield* chat.into(id, threadId);
  const other = yield* begin(chat, quay, channel, `Who is at ${channel}?`);
  yield* chat.answers(threadId, reply(other.name, `Nobody at ${channel}`));
  yield* said(chat, quay, other.place, 1);
  return other;
});
/** What a message is called for the agent of a thread. */
export const numberOf = Effect.fnUntraced(function* (chat: ChatHost, id: ThreadId, words: string) {
  const all = yield* chat.toldTo(id);
  const quoted = all.flatMap(({ before = [] }) => before).find(({ text }) => text.includes(words))?.message;
  const own = all.find(({ text }) => text.includes(words))?.via?.message;
  return yield* Effect.orDie(Effect.fromNullishOr(quoted ?? own));
});
export const lastShown = (chat: ChatHost, id: ThreadId, state: string) =>
  Effect.map(chat.store.replies.shown(id), (all) => all.at(-1)).pipe(
    Effect.orDie,
    passing("1 second"),
    waitUntil(`a reply that is ${state}`, (one) => one?.state === state),
  );
export const notesIn = (chat: ChatHost, id: ThreadId) =>
  Effect.map(chat.toldTo(id), (all) => all.flatMap(({ note, text }) => (note === undefined ? [] : [text])));

/** Two places of one thread, `pier` and `dock`, and a turn of its own from the first one with these words. */
export const together = Effect.fnUntraced(function* (options?: QuayOptions) {
  const { quay, chat, direct } = yield* linked(options);
  const pier = yield* begin(chat, quay, "Pier", "Is the pier open?");
  yield* chat.answers(pier.threadId, reply(pier.name, "It is"));
  yield* said(chat, quay, pier.place, 1);
  const dock = yield* also(chat, quay, pier.threadId, "Dock");
  return { quay, chat, direct, pier, dock, threadId: pier.threadId };
});
/**
 * The place below what the bot has said there last, once Loft knows whose answers come there. It writes that down a
 * moment after the message is there, in which no person has answered yet.
 */
export const belowLast = Effect.fnUntraced(function* (chat: ChatHost, quay: Quay, place: ChatThread.ChatThread) {
  const last = yield* Effect.fromNullishOr((yield* saidIn(quay, place)).at(-1));
  const below = yield* quay.startThread(place, last.id);
  yield* chat.store.openings
    .at(QUAY, ChatThread.toString(below))
    .pipe(Effect.orDie, passing("1 second"), waitForSome("the place for answers"));
  return below;
});
