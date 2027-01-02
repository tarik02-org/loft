import { mentionsSelf, repliesToSelf } from "effect/chat/ChatMessage";
import type { ChatMessage } from "effect/chat/ChatMessage";
import * as ChatThread from "effect/chat/ChatThread";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

import type { ChatConnection } from "../contract/Connections.ts";
import { makeOpenTies } from "./openTies.ts";
import type { Bundle } from "./store/bundles.ts";
import { threadAt } from "./store/ties.ts";

/** Of a loud channel, the last ones. */
const MOST_MESSAGES = 200;

const at = ({ timestamp }: ChatMessage) => DateTime.toEpochMillis(timestamp);

/** What of a channel is told together, and what of it waits for that. */
export const makeWaited = Effect.fn("makeWaited")(function* () {
  const { openTieAt, openedAt } = yield* makeOpenTies();

  /** Whether what is said in a place goes to a thread by itself, and not with all else of its channel. */
  const isApart = Effect.fnUntraced(function* ({ id }: Pick<ChatConnection, "id">, place: string) {
    return (yield* openTieAt(id, place)) !== undefined || (yield* openedAt(id, place)) !== undefined;
  });

  return {
    isApart,
    /** What people have said in a channel since its bundle began, the last one first: all of it, or above one message. */
    waitedIn: Effect.fnUntraced(function* (
      connection: ChatConnection,
      { place, firstAt }: Pick<Bundle, "place" | "firstAt">,
      below?: ChatMessage,
    ) {
      const { adapter, groups } = connection;
      const channel = threadAt(place);
      // From a time on and not from a message, which may be deleted: what stands above it was read already.
      const all = yield* (groups?.talk(channel) ?? adapter.history(channel, { direction: "backward" })).pipe(
        Stream.takeWhile((one) => at(one) >= firstAt),
        Stream.filter((one) => below === undefined || at(one) <= at(below)),
        Stream.take(MOST_MESSAGES),
        Stream.runCollect,
      );
      // A service may count in seconds. It is in no place of these itself if it stands in a thread.
      const above = all.slice(all.findIndex(({ id }) => id === below?.id) + 1);
      const inChain = ({ thread }: ChatMessage) => groups?.isChain(thread) === true;
      const chains = new Set(above.filter(inChain).map(({ thread }) => ChatThread.toString(thread)));
      const apart = new Set(yield* Effect.filter(chains, (chain) => isApart(connection, chain)));
      return {
        last: all[0],
        said: above
          // What was said to the bot came at once.
          .filter((one) => !one.author.isSelf && !one.author.isBot && !mentionsSelf(one))
          .filter((one) => !inChain(one) || !(repliesToSelf(one) || apart.has(ChatThread.toString(one.thread))))
          // Among all else of the group nobody knows what an answer is to, so it is read as one that stands there.
          .map((one) => (inChain(one) ? Object.assign({}, one, { thread: channel }) : one)),
        isCut: all.length >= MOST_MESSAGES,
      };
    }),
  };
});
