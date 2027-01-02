import { ask } from "@loft/database/Store";
import type { ThreadId } from "@loft/domain/Thread";
import { calledOf } from "@loft/domain/Who";
import { Threads } from "@loft/plugin/server/Threads";
import type { ChatError } from "effect/chat/ChatError";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";

import { AWAY } from "../Away.ts";
import type { ChatConnection } from "../contract/Connections.ts";
import { landing } from "../contract/landing.ts";
import { ChatStore } from "./ChatStore.ts";
import { refused } from "./handable.ts";
import { threadAt } from "./store/ties.ts";
import { isPersonsOwn } from "./telling.ts";
import { makeTurnNow } from "./turnNow.ts";

/** Has a thread know who was turned away since, above the message of the owner that may mean one. Within a transaction. */
export const makeTellingAway = Effect.fn("makeTellingAway")(function* () {
  const store = yield* ChatStore;
  const threads = yield* Threads;
  return Effect.fnUntraced(function* (
    { id: connectionId, serviceName }: ChatConnection,
    threadId: ThreadId,
    /** What Loft calls the message. */
    message: string,
  ) {
    const all = (yield* store.lines.tellAway(connectionId, threadId)).map(({ id, who, called, at, text }) => ({
      id,
      name: calledOf(who),
      called,
      at,
      words: text,
    }));
    yield* all.length === 0
      ? Effect.void
      : threads.add(threadId, [{ key: `away:${message}`, item: AWAY.make({ serviceName, all }) }], {
          wakes: false,
          remember: Effect.void,
        });
  });
});

/**
 * Lets an agent write back to somebody who was turned away, at the word of the owner alone: once, and to where they wrote.
 * Nothing is tied to that, so what they write next is turned away as before.
 */
export const makeWritingBack = Effect.fn("makeWritingBack")(function* (
  connections: Effect.Effect<ReadonlyArray<ChatConnection>>,
) {
  const store = yield* ChatStore;
  const turnOf = yield* makeTurnNow();

  /** Makes sure that it may be now, and says to whom it goes. */
  const find = Effect.fn("Chat.findTurnedAway")(function* (threadId: ThreadId, name: string) {
    if (!isPersonsOwn(yield* turnOf(threadId))) {
      return yield* refused("Only at the word of the person you work for, in this very turn, can you write to them.");
    }
    const to = yield* ask(store.lines.away(threadId, name.trim()));
    if (to === undefined) {
      return yield* refused("There is nobody by this number whom you were told of here.");
    }
    const connection = (yield* connections).find(({ id }) => id === to.connectionId);
    return connection === undefined
      ? yield* refused("The chat that they wrote in is not connected now, or turned off.")
      : { connection, to, called: `${calledOf(to.who)} in ${to.called}` };
  });

  return {
    find,
    writeBack: Effect.fn("Chat.writeBack")(function* (threadId: ThreadId, name: string, text: string) {
      const { connection, to, called } = yield* find(threadId, name);
      const { adapter } = connection;
      if (!(yield* ask(store.lines.takeAnswer(to.id)))) {
        return yield* refused(
          "They were answered already. For more than one answer the person changes what they may, in the rules of the chat.",
        );
      }
      const written = yield* landing(
        Effect.gen(function* () {
          const { id } = yield* adapter.post(threadAt(to.place), { markdown: text });
          yield* ask(store.written.add(connection.id, to.place, [id]));
        }),
      ).pipe(Effect.result);
      if (Result.isFailure(written)) {
        return yield* notWritten(written.failure);
      }
      return called;

      function notWritten(error: ChatError) {
        return error.retry === "denied"
          ? Effect.andThen(
              ask(store.lines.giveBack(to.id)),
              refused("The service did not take it: they may have left, or the bot may not write there."),
            )
          : refused("The service did not say whether it got there, so it is not sent again. Tell the person so.");
      }
    }),
  };
});
