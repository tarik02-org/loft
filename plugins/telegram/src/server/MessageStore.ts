import type { ChatMessage } from "effect/chat/ChatMessage";
import type { ChatThread } from "effect/chat/ChatThread";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Stream from "effect/Stream";

import type { StoredBot } from "./BotStore.ts";
import type { MovedGroup } from "./GroupStore.ts";

/** What one bot has heard and said, for as long as somebody may come back to it. */
export interface Messages {
  /** Once, however often it comes: what it says now is what holds. */
  readonly keep: (message: ChatMessage) => Effect.Effect<void>;
  /** What the bot has made of a message of its own. */
  readonly reword: (thread: ChatThread, id: string, text: string) => Effect.Effect<void>;
  /** Has a chain begin with a message that stands in a chat: whoever answers it goes on there. */
  readonly beginsChain: (thread: ChatThread, id: string, chain: ChatThread) => Effect.Effect<void>;
  readonly forget: (thread: ChatThread, id: string) => Effect.Effect<void>;
  readonly find: (thread: ChatThread, id: string) => Effect.Effect<ChatMessage | undefined>;
  /** Where a message of a chat belongs, if that is known. */
  readonly placeOfMessage: (thread: ChatThread, id: string) => Effect.Effect<ChatThread | undefined>;
  /** The last message there that is not of the bot. */
  readonly lastOfOthers: (thread: ChatThread, self: string) => Effect.Effect<string | undefined>;
  /** The last message of somebody, for how Telegram called them there. */
  readonly lastBy: (userId: string) => Effect.Effect<ChatMessage | undefined>;
  /** Those before or after one, or all. A chain has the message that it began with, which stands in the chat itself. */
  readonly history: (
    thread: ChatThread,
    direction: "backward" | "forward",
    from?: string,
  ) => Stream.Stream<ChatMessage>;
  /** All of a chat and of its chains, the last one first. What is said in topics is not of it. */
  readonly talk: (chat: ChatThread) => Stream.Stream<ChatMessage>;
  /** A group has another ID: all that was said there was said before what has that one, by `beforeId`. */
  readonly move: (group: MovedGroup) => Effect.Effect<void>;
  /** Forgets what is older than the person wants it kept, and of a chat more than people write in years. */
  readonly forgetOld: Effect.Effect<void>;
}

/** The table `messages`. */
export class MessageStore extends Context.Service<
  MessageStore,
  { readonly of: (bot: Pick<StoredBot, "id" | "keptDays">) => Messages }
>()("telegram/MessageStore") {}
