import { keepSaying } from "@loft/plugin-chat/contract/WorkSign";
import type { WorkSign } from "@loft/plugin-chat/contract/WorkSign";
import type { ChatThread } from "effect/chat/ChatThread";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { draft } from "./drafting.ts";
import type { Draft } from "./drafting.ts";
import { isOfOne, placeOf } from "./places.ts";
import type { AskTelegram } from "./telegram.ts";

/** Telegram says for how long a draft lasts, 30 seconds, and nowhere how often it takes one: if this is too often, it says so. */
const DRAFT = { pace: "500 millis", lasts: "20 seconds" } as const;
/** An action lasts for five seconds. */
const TYPING = { pace: "4 seconds", lasts: "4 seconds" } as const;
const MOST_DRAFTS = 1_000_000_000;

const FENCE = /^ {0,3}```/gm;
/** With an end for code that is still being written. */
const closed = (markdown: string): string =>
  (markdown.match(FENCE) ?? []).length % 2 === 0 ? markdown : `${markdown}\n\`\`\``;
const inItalics = (step: string | undefined) => {
  if (step === undefined) {
    return { text: "" };
  }
  const text = `${step.charAt(0).toUpperCase()}${step.slice(1)}…`;
  return { text, entities: [{ type: "italic", offset: 0, length: text.length }] };
};

/** As Telegram shows it: with one person a draft, in which the answer grows, and in groups that the bot is typing. */
export const atWorkIn = (telegram: AskTelegram, thread: ChatThread): WorkSign | undefined => {
  const place = placeOf(thread);
  if (place === undefined) {
    return undefined;
  }
  const at = {
    chat_id: Number(place.chatId),
    ...(place.topicId === undefined ? {} : { message_thread_id: Number(place.topicId) }),
  };
  if (!isOfOne(place)) {
    return {
      hasAnswer: false,
      show: () =>
        keepSaying({
          ...TYPING,
          now: Effect.succeed("typing"),
          say: (action) =>
            Effect.flatMap(telegram, ({ api }) => api.call("sendChatAction", { ...at, action }, { retry: false })),
        }),
    };
  }
  return {
    hasAnswer: true,
    show: Effect.fnUntraced(function* (now, { canStop }) {
      const as: Draft = {
        draft_id: 1 + ((yield* Clock.currentTimeMillis) % MOST_DRAFTS),
        can_stop: canStop,
      };
      return yield* keepSaying({
        ...DRAFT,
        now,
        say: ({ step, answer }) =>
          Effect.flatMap(telegram, ({ api, drafts }) =>
            answer === undefined
              ? // Without a text Telegram itself says that the bot thinks.
                api.call("sendMessageDraft", { ...at, ...as, ...inItalics(step) }, { retry: false })
              : draft(drafts, thread, closed(answer.slice(0, drafts.descriptor.limits.messageLength)), as),
          ),
      });
    }),
  };
};
