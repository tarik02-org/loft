import type { ThreadId } from "@loft/domain/Thread";
import { Threads } from "@loft/plugin/server/Threads";
import * as Effect from "effect/Effect";

import type { ChatConnection } from "../contract/Connections.ts";
import { OTHERS } from "../Others.ts";
import { ChatStore } from "./ChatStore.ts";
import type { Sent } from "./store/replies.ts";

/**
 * Has the thread of the chat with the owner know what other threads have sent there: it stands in that thread, above the
 * message with which the owner may mean it. It wakes nobody. Within a transaction.
 */
export const makeTellingOthers = Effect.fn("makeTellingOthers")(function* () {
  const store = yield* ChatStore;
  const threads = yield* Threads;
  return Effect.fnUntraced(function* (
    { id: connectionId, serviceName }: ChatConnection,
    direct: string,
    threadId: ThreadId,
    /** What Loft calls the message. */
    message: string,
  ) {
    const last = new Map<ThreadId, Sent>();
    for (const one of yield* store.replies.tellOthers(connectionId, direct, threadId)) {
      last.delete(one.threadId);
      last.set(one.threadId, one);
    }
    const found = yield* Effect.forEach(last.values(), ({ threadId: other, at, begins }) =>
      threads.get(other).pipe(
        Effect.map(({ title }) => [{ threadId: other, title, at, words: begins }]),
        Effect.catchTag("NotFound", () => Effect.succeed([])),
      ),
    );
    const all = found.flat();
    yield* all.length === 0
      ? Effect.void
      : threads.add(threadId, [{ key: `others:${message}`, item: OTHERS.make({ serviceName, all }) }], {
          wakes: false,
          remember: Effect.void,
        });
  });
});
