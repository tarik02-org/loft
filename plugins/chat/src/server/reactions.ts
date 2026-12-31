import { ask } from "@loft/database/Store";
import { calledOf } from "@loft/domain/Who";
import * as Excerpt from "@loft/utils/Excerpt";
import type { ReactionAdded, ReactionRemoved } from "effect/chat/ChatEvent";
import * as ChatThread from "effect/chat/ChatThread";
import * as Effect from "effect/Effect";

import type { ChatConnection } from "../contract/Connections.ts";
import { settle } from "../rules.ts";
import { ChatStore } from "./ChatStore.ts";
import { threadAt } from "./store/ties.ts";

/** Of the message, so that its agent knows which one it is. */
const LONGEST = 60;

/**
 * Keeps what people put on what agents have written. It begins nothing: an agent hears of it with the next message that
 * comes to it. On any other message of the bot, such as one that asks for leave, it means nothing.
 */
export const makeReactions = Effect.fn("makeReactions")(function* () {
  const store = yield* ChatStore;

  /** Who it is, for the agent, or nothing of somebody who may have nothing done. */
  const byWhom = Effect.fnUntraced(function* (connection: ChatConnection, userId: string, place: string) {
    const owner = yield* ask(store.owners.of(connection.id));
    if (owner === undefined || owner.userId === userId) {
      return owner === undefined ? undefined : { name: null };
    }
    const { known, kind } = yield* connection.who(userId);
    const { may } = settle(yield* ask(store.rules.of(connection.id)), {
      person: { userId, kind, isOwner: false },
      place: { id: place, isDirect: false },
    });
    return may.value === "nothing" ? undefined : { name: calledOf(known) };
  });

  return Effect.fnUntraced(function* (connection: ChatConnection, event: ReactionAdded | ReactionRemoved) {
    const { messageId, userId, emoji } = event;
    const place = ChatThread.toString(event.thread);
    const reply = yield* ask(store.replies.withPosted(connection.id, place, messageId));
    if (reply === undefined) {
      return;
    }
    const one = { replyId: reply.id, messageId, userId, emoji };
    if (event._tag === "ReactionRemoved") {
      return yield* ask(store.reactions.remove(one));
    }
    const by = yield* byWhom(connection, userId, place);
    if (by === undefined) {
      return;
    }
    const { text } = yield* Effect.orElseSucceed(
      connection.adapter.fetchMessage(threadAt(reply.place), messageId),
      () => ({ text: "" }),
    );
    yield* ask(store.reactions.add(one, { ...by, words: Excerpt.start(Excerpt.line(text), LONGEST) }));
  });
});
