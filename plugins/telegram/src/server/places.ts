import * as TelegramChat from "@effect/chat-telegram/TelegramChat";
import * as ChatThread from "effect/chat/ChatThread";
import * as Option from "effect/Option";

import { PLUGIN } from "../Bot.ts";

// Places in Telegram: a chat, `-100123`, a topic of one, `-100123/45`, and a chain of replies, `-100123/r67`, by the
// message that it began with: any in a group, and with one person those below what an agent wrote first. Telegram itself knows nothing of the last, so only Loft writes it so.
// A group gets another ID once it becomes a supergroup, and its messages are counted anew there. Those from before get
// numbers below zero, in the same order: Telegram has none of them any more, and no other is taken for one.

const CHAIN = /^(-?\d{1,16})\/r(-?[1-9]\d{0,15})$/;
/** More than a chat has messages. */
export const BEFORE = 1_000_000_000_000;
/** IDs of supergroups and channels are below this. */
const SUPERGROUPS = -1_000_000_000_000;

interface Place {
  readonly chatId: string;
  readonly topicId?: string | undefined;
  /** The first message of a chain. */
  readonly rootId?: string | undefined;
}

export const placeOf = (thread: ChatThread.ChatThread): Place | undefined => {
  const [, chatId, rootId] = CHAIN.exec(thread.id) ?? [];
  if (chatId !== undefined) {
    return { chatId, rootId };
  }
  const parts = Option.getOrUndefined(TelegramChat.parts(thread));
  return parts === undefined ? undefined : { chatId: parts.chatId, topicId: parts.messageThreadId };
};

export const chatAt = (chatId: string) => TelegramChat.thread(chatId);
export const chainAt = (chatId: string, rootId: string) => ChatThread.make(PLUGIN, `${chatId}/r${rootId}`);
/** How all chains of a chat begin, and no topic of it. */
export const chainsOf = ({ id }: ChatThread.ChatThread) => `${id}/r`;

/** Where Telegram takes a message for it. */
export const sentTo = (thread: ChatThread.ChatThread): ChatThread.ChatThread => {
  const place = placeOf(thread);
  return place?.rootId === undefined ? thread : chatAt(place.chatId);
};

/** Whether Telegram may give it another ID, or has done that. */
export const isBasicGroup = (chatId: string): boolean => Number(chatId) < 0 && Number(chatId) > SUPERGROUPS;
/** What a message is called from the time before its group got another ID. */
export const beforeId = (id: string): string => String(Number(id) - BEFORE);
export const isFromBefore = (id: string): boolean => id.startsWith("-");
/** Where a place of a group is, now that this has another ID. */
export const placeNow =
  (from: string, to: string) =>
  (thread: ChatThread.ChatThread): ChatThread.ChatThread => {
    const { chatId, rootId } = placeOf(thread) ?? {};
    return chatId !== from ? thread : rootId === undefined ? chatAt(to) : chainAt(to, beforeId(rootId));
  };

/** Telegram gives chats of one person their ID, and all others one below zero. */
export const isOfOne = ({ chatId }: Place): boolean => !chatId.startsWith("-");

/** Where a person opens it. Only supergroups have such addresses, and only for those who are in them. */
export const linkTo = (thread: ChatThread.ChatThread, messageId?: string): string | null => {
  const { chatId, topicId, rootId } = placeOf(thread) ?? {};
  const [, group] = /^-100(\d+)$/.exec(chatId ?? "") ?? [];
  const at = messageId ?? rootId;
  if (group === undefined || (at === undefined ? topicId === undefined : isFromBefore(at))) {
    return null;
  }
  return ["https://t.me/c", group, topicId, at].filter((part) => part !== undefined).join("/");
};
