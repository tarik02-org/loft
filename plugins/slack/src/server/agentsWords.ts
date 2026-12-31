import { ask } from "@loft/database/Store";
import * as SlackChat from "@effect/chat-slack/SlackChat";
import type { ChatAdapter } from "effect/chat/ChatAdapter";
import { NotAccepted } from "effect/chat/ChatHandler";
import type { ChatMessage } from "effect/chat/ChatMessage";
import type { ChatThread } from "effect/chat/ChatThread";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";

import { SentStore } from "./SentStore.ts";

/** Slack mostly answers at once to whoever sends. It tells again of what was not taken in three seconds. */
const LOOKS = { schedule: Schedule.spaced("200 millis"), times: 10 };

const channelOf = (thread: ChatThread) => Option.getOrUndefined(SlackChat.parts(thread))?.channel;
const byAgent = (message: ChatMessage): ChatMessage => ({ ...message, author: { ...message.author, isBot: true } });

/**
 * What an agent has sent as the person has the person's account, whose word an agent does as if it was said in Loft. So
 * it would give itself leave where the bot hears it. It is the word of a bot instead, which nobody hears.
 */
export const makeAgentsWords = Effect.fn("makeAgentsWords")(function* (teamId: string) {
  const store = yield* SentStore;
  const among = (channel: string, times: ReadonlyArray<string>) => ask(store.among({ teamId, channel }, times));

  const known = Effect.fnUntraced(function* (thread: ChatThread, messages: Arr.NonEmptyReadonlyArray<ChatMessage>) {
    const channel = channelOf(thread);
    if (channel === undefined) {
      return messages;
    }
    const { sent, onItsWay } = yield* among(
      channel,
      messages.map(({ id }) => id),
    );
    return Arr.map(messages, (message) =>
      sent.has(message.id) || onItsWay.has(message.id) ? byAgent(message) : message,
    );
  });

  return {
    /** One that Slack has just told of, or what became of it. While it may be on its way, nobody can say whose it is. */
    heard: Effect.fnUntraced(function* (message: ChatMessage) {
      const channel = channelOf(message.thread);
      if (channel === undefined || message.author.isBot || message.author.isSelf) {
        return message;
      }
      const { sent, onItsWay } = yield* among(channel, [message.id]).pipe(
        Effect.repeat({ ...LOOKS, while: (found) => found.onItsWay.has(message.id) && !found.sent.has(message.id) }),
      );
      if (sent.has(message.id)) {
        return byAgent(message);
      }
      return onItsWay.has(message.id) ? yield* new NotAccepted({}) : message;
    }),
    /** The same of all that is read back. */
    readBack: (adapter: ChatAdapter): ChatAdapter => ({
      ...adapter,
      history: (thread, options) =>
        adapter.history(thread, options).pipe(Stream.mapArrayEffect((messages) => known(thread, messages))),
    }),
  };
});
