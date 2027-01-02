import { ask } from "@loft/database/Store";
import type { Thread, ThreadId } from "@loft/domain/Thread";
import { Threads } from "@loft/plugin/server/Threads";
import * as Effect from "effect/Effect";

import type { ConnectionId } from "../contract/Chat.ts";
import type { Fields } from "../rules.ts";
import { ChatStore } from "./ChatStore.ts";

/**
 * What a place is tied to. A conversation of its own is over once a person has put its thread aside: then it is as if it
 * were tied to none, and its rules hold. A place that is one conversation goes on in the same thread, which a message
 * opens again.
 */
export const makeOpenTies = Effect.fn("makeOpenTies")(function* () {
  const store = yield* ChatStore;
  const threads = yield* Threads;
  const isSo = (id: ThreadId, wanted: (thread: Thread) => boolean) =>
    threads.get(id).pipe(
      Effect.map(wanted),
      Effect.catchTag("NotFound", () => Effect.succeed(false)),
    );
  const isOpen = (id: ThreadId) => isSo(id, ({ closedAt }) => closedAt === null);
  const isThere = (id: ThreadId) => isSo(id, () => true);

  const openTieAt = Effect.fnUntraced(function* (id: ConnectionId, place: string) {
    const tie = yield* ask(store.ties.at(id, place));
    return tie !== undefined && (yield* isOpen(tie.threadId)) ? tie : undefined;
  });
  const wholeTieAt = Effect.fnUntraced(function* (id: ConnectionId, place: string, goesTo: Fields["goesTo"]) {
    if (typeof goesTo === "object") {
      return yield* openTieAt(id, place);
    }
    const tie = yield* ask(store.ties.at(id, place));
    return tie !== undefined && (yield* isThere(tie.threadId)) ? tie : undefined;
  });
  return {
    isThere,
    openTieAt,
    /** Of a place that is one conversation: also with a thread that was put aside, unless the person has chosen one. */
    wholeTieAt,
    /** The thread that wrote first what stands above the place, for the first answer to it. */
    openedAt: Effect.fnUntraced(function* (id: ConnectionId, place: string) {
      const threadId = yield* ask(store.openings.at(id, place));
      return threadId !== undefined && (yield* isOpen(threadId)) ? threadId : undefined;
    }),
    /** The one thread of a channel, whether or not something was said in the channel itself: none if it has none yet. */
    threadOf: Effect.fnUntraced(function* (id: ConnectionId, channel: string, goesTo: Fields["goesTo"]) {
      const tie = yield* wholeTieAt(id, channel, goesTo);
      if (tie !== undefined || goesTo !== "placeThread") {
        return tie?.threadId ?? (typeof goesTo === "object" ? goesTo.threadId : null);
      }
      const threadId = yield* ask(store.openings.at(id, channel));
      return threadId !== undefined && (yield* isThere(threadId)) ? threadId : null;
    }),
  };
});
