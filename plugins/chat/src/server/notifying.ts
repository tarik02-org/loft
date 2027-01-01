import { ask } from "@loft/database/Store";
import { PluginId } from "@loft/domain/Plugin";
import type { ThreadId } from "@loft/domain/Thread";
import { Self } from "@loft/plugin/Self";
import { NotificationChannels, NotTold } from "@loft/plugin/server/NotificationChannels";
import type { NotificationChannel, ToNotify } from "@loft/plugin/server/NotificationChannels";
import type { ChatError } from "effect/chat/ChatError";
import { linkButton } from "effect/chat/ChatUi";
import * as Effect from "effect/Effect";

import type { ConnectionId } from "../contract/Chat.ts";
import type { ChatConnection } from "../contract/Connections.ts";
import { asItIs } from "./asItIs.ts";
import { ChatStore } from "./ChatStore.ts";
import { noteLine } from "./ownLines.ts";
import { openBelow } from "./openBelow.ts";
import { threadAt } from "./store/ties.ts";

const notTold = (error: ChatError) => new NotTold({ detail: error.message, isFinal: error.retry === "denied" });

/** What Loft finds a message by later: the chat may be another one by then. */
const markOf = (messageId: string, place: string) => `${messageId} ${place}`;
const placeIn = (mark: string) => {
  const end = mark.indexOf(" ");
  return { messageId: mark.slice(0, end), thread: threadAt(mark.slice(end + 1)) };
};

interface NotifyingOptions {
  /** Whether the person is asked in their direct chat already for what a thread waits for. */
  readonly isAskedIn: (id: ConnectionId, threadId: ThreadId) => Effect.Effect<boolean>;
  /** Whether a thread is in the zone of a connection. */
  readonly isWithin: (id: ConnectionId, threadId: ThreadId) => Effect.Effect<boolean>;
}

/** Notifications of Loft in the chat that the person has with a bot alone. */
export const makeNotifying = Effect.fn("makeNotifying")(function* ({ isAskedIn, isWithin }: NotifyingOptions) {
  const store = yield* ChatStore;
  const channels = yield* NotificationChannels;
  const self = yield* Self;

  /** The direct chat itself says so already: with buttons, or as the answer that the person waits for there. */
  const isThere = Effect.fnUntraced(function* (
    id: ConnectionId,
    direct: string,
    { threadId, kind }: Pick<ToNotify, "threadId" | "kind">,
  ) {
    if (threadId === undefined || kind === undefined || kind === "failed") {
      return false;
    }
    return kind === "asks"
      ? yield* isAskedIn(id, threadId)
      : (yield* ask(store.ties.ofThread(threadId))).some(
          (tie) => tie.connectionId === id && tie.place === direct && !tie.isFirst,
        );
  });

  const channelOf = (connection: ChatConnection): NotificationChannel => {
    const { id, name, serviceName, adapter } = connection;
    const owner = ask(store.owners.of(id));
    const takeBack = Effect.fnUntraced(function* (mark: string) {
      const { messageId, thread } = placeIn(mark);
      yield* adapter.delete(thread, messageId).pipe(
        Effect.catchTag("ChatError", (error) =>
          // Some services delete nothing that is old, but let it say something else.
          error.retry === "denied"
            ? Effect.ignore(adapter.edit(thread, messageId, { markdown: "This no longer needs you." }))
            : Effect.fail(notTold(error)),
        ),
      );
    });
    return {
      name: id,
      of: PluginId.make(id.slice(0, id.indexOf(":"))),
      title: `${serviceName} · ${name}`,
      isReady: Effect.map(owner, (one) => one !== undefined),
      tell: Effect.fn("Chat.notify")(function* (one) {
        const { title, body, url, before } = one;
        const known = yield* owner;
        if (known === undefined) {
          return yield* new NotTold({ detail: "Link your account in Connections first", isFinal: true });
        }
        // A message that is only changed makes no sound, so the next one is a new one.
        yield* before === undefined ? Effect.void : takeBack(before);
        if (yield* isThere(id, known.direct, one)) {
          return undefined;
        }
        const markdown = `${asItIs(title)}\n${body}`;
        const posted = yield* adapter
          .post(threadAt(known.direct), {
            markdown,
            actions: [linkButton({ label: "Open in Loft", url })],
          })
          .pipe(Effect.catchTag("ChatError", notTold));
        // Whoever answers it writes to that thread.
        yield* one.threadId !== undefined && (yield* isWithin(id, one.threadId))
          ? openBelow(store, connection, threadAt(known.direct), posted.id, one.threadId)
          : noteLine(store, connection, known.direct, { messageId: posted.id, words: markdown });
        return markOf(posted.id, known.direct);
      }),
      takeBack,
    };
  };

  return {
    /** Has the person told there, for as long as the connection is there and on. */
    follow: (connection: ChatConnection): Effect.Effect<never> =>
      Effect.scoped(Effect.andThen(channels.add(channelOf(connection), self), Effect.never)),
  };
});
