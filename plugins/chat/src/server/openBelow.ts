import { ask } from "@loft/database/Store";
import type { ThreadId } from "@loft/domain/Thread";
import * as ChatThreads from "effect/chat/ChatThread";
import * as Effect from "effect/Effect";

import type { ChatConnection } from "../contract/Connections.ts";
import type { ChatStore } from "./ChatStore.ts";

/** Notes to which thread an answer to a message of the bot goes. Without it, one goes by the rules. */
export const openBelow = Effect.fnUntraced(
  function* (
    { openings }: Pick<ChatStore["Service"], "openings">,
    { id: connectionId, adapter }: ChatConnection,
    thread: ChatThreads.ChatThread,
    messageId: string,
    threadId: ThreadId,
  ) {
    if (!adapter.descriptor.capabilities.has("startThread")) {
      return;
    }
    const below = yield* adapter.startThread(thread, messageId);
    yield* ask(openings.add(connectionId, ChatThreads.toString(below), threadId));
  },
  Effect.ignore({ log: "Warn", message: "An answer to what was written first will not find its thread" }),
);
