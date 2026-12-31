import { ChatMessage } from "effect/chat/ChatMessage";
import * as ChatThread from "effect/chat/ChatThread";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import type { BotId } from "../Bot.ts";
import { MessageStore } from "./MessageStore.ts";
import { beforeId, chainsOf, placeNow, placeOf } from "./places.ts";

export interface MessageRow {
  readonly bot: BotId;
  readonly chatId: string;
  readonly id: string;
  /** Where it was said first. */
  readonly place: string;
  readonly authorId: string;
  readonly saidAt: number;
  readonly content: ChatMessage;
}
export interface MessageTables {
  readonly bots: ReadonlyMap<string, unknown>;
  readonly messages: Map<string, MessageRow>;
}

const Stored = Schema.fromJsonString(Schema.toCodecJson(ChatMessage));
const [encode, decode] = [Schema.encodeEffect(Stored), Schema.decodeEffect(Stored)];
const chatOf = (thread: ChatThread.ChatThread) => placeOf(thread)?.chatId ?? "";
const nameOf = (bot: BotId, chatId: string, id: string) => `${bot} ${chatId} ${id}`;

/** `MessageStore` in memory, for these bots. It has no bound on how much is kept of one chat. */
export const messageStoreTest = ({ bots, messages }: MessageTables) =>
  Layer.succeed(MessageStore, {
    of: ({ id: bot, keptDays }) => {
      const at = (thread: ChatThread.ChatThread, id: string) => messages.get(nameOf(bot, chatOf(thread), id));
      /** In the order in which they were said. */
      const all = () =>
        [...messages.values()]
          .filter((row) => row.bot === bot)
          .toSorted((one, other) => Number(one.id) - Number(other.id));
      const within = (thread: ChatThread.ChatThread) =>
        all().filter(
          ({ chatId, place, id }) =>
            chatId === chatOf(thread) && (place === thread.id || id === placeOf(thread)?.rootId),
        );
      return {
        keep: Effect.fnUntraced(function* (message) {
          const { thread, id, author, timestamp } = message;
          const content = yield* encode(message).pipe(Effect.flatMap(decode), Effect.orDie);
          if (bots.has(bot)) {
            const chatId = chatOf(thread);
            const row = { bot, chatId, id, place: thread.id, authorId: author.id };
            const saidAt = DateTime.toEpochMillis(timestamp);
            messages.set(nameOf(bot, chatId, id), { ...row, saidAt, ...at(thread, id), content });
          }
        }),
        reword: (thread, id, text) =>
          Effect.sync(() => {
            const row = at(thread, id);
            if (row !== undefined) {
              messages.set(nameOf(bot, row.chatId, id), { ...row, content: { ...row.content, text } });
            }
          }),
        beginsChain: (thread, id, chain) =>
          Effect.sync(() => {
            const row = at(thread, id);
            if (row !== undefined) {
              messages.set(nameOf(bot, row.chatId, id), { ...row, place: chain.id });
            }
          }),
        forget: (thread, id) => Effect.sync(() => void messages.delete(nameOf(bot, chatOf(thread), id))),
        find: (thread, id) => Effect.sync(() => at(thread, id)?.content),
        placeOfMessage: (thread, id) =>
          Effect.sync(() => {
            const row = at(thread, id);
            return row === undefined ? undefined : ChatThread.make(thread.platform, row.place);
          }),
        lastOfOthers: (thread, self) =>
          Effect.sync(() => within(thread).findLast(({ authorId }) => authorId !== self)?.id),
        lastBy: (userId) =>
          Effect.sync(
            () =>
              all()
                .filter(({ authorId }) => authorId === userId)
                .toSorted((one, other) => one.saidAt - other.saidAt)
                .at(-1)?.content,
          ),
        history: (thread, direction, from) =>
          Stream.suspend(() => {
            const isBackward = direction === "backward";
            const wanted = within(thread).filter(
              ({ id }) => from === undefined || (isBackward ? Number(id) < Number(from) : Number(id) > Number(from)),
            );
            return Stream.fromIterable((isBackward ? wanted.toReversed() : wanted).map(({ content }) => content));
          }),
        talk: (chat) =>
          Stream.suspend(() =>
            Stream.fromIterable(
              all()
                .filter((row) => row.chatId === chatOf(chat))
                .filter(({ place }) => place === chat.id || place.startsWith(chainsOf(chat)))
                .toReversed()
                .map(({ content }) => content),
            ),
          ),
        move: ({ from, to }) =>
          Effect.sync(() => {
            const now = placeNow(from, to);
            for (const row of all().filter(({ chatId }) => chatId === from)) {
              const { thread, replyTo, ...content } = row.content;
              const place = now(ChatThread.make(thread.platform, row.place));
              const id = beforeId(row.id);
              messages.delete(nameOf(bot, from, row.id));
              messages.set(nameOf(bot, to, id), {
                ...row,
                chatId: to,
                id,
                place: place.id,
                content: {
                  ...content,
                  id,
                  thread: place,
                  ...(replyTo === undefined ? {} : { replyTo: { ...replyTo, messageId: beforeId(replyTo.messageId) } }),
                },
              });
            }
          }),
        forgetOld: Effect.map(Clock.currentTimeMillis, (now) => {
          for (const { chatId, id, saidAt } of all()) {
            if (keptDays !== null && saidAt < now - Duration.toMillis(Duration.days(keptDays))) {
              messages.delete(nameOf(bot, chatId, id));
            }
          }
        }),
      };
    },
  });
