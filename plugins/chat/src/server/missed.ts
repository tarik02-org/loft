import { ask } from "@loft/database/Store";
import { throughOutages } from "@loft/database/statements";
import type { MessageCreated } from "effect/chat/ChatEvent";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

import type { NotAccepted } from "effect/chat/ChatHandler";
import { ChatStore } from "./ChatStore.ts";
import { threadAt } from "./store/ties.ts";
import type { Tie } from "./store/ties.ts";
import type { ChatConnection } from "../contract/Connections.ts";

/** Where nobody wrote for longer, nobody waits. */
const TIED_DAYS = 14;
/** An answer to what is older comes too late to be one. */
const ANSWERED_AFTER = Duration.toMillis(Duration.days(1));
const MOST_MESSAGES = 200;

/**
 * Reads what was written in tied places while Loft did not hear them. A service sends that again for a while, or not at
 * all, so nobody relies on it. What somebody mentioned the bot for elsewhere is not looked for.
 */
export const makeMissed = Effect.fn("makeMissed")(function* (
  heard: (connection: ChatConnection, event: MessageCreated) => Effect.Effect<void, NotAccepted>,
) {
  const store = yield* ChatStore;

  const readAt = Effect.fnUntraced(function* (connection: ChatConnection, { place, channel, lastId }: Tie) {
    const thread = threadAt(place);
    const kind = place !== channel ? "thread" : (yield* connection.aloneWith(thread)) === null ? "channel" : "direct";
    const since = (yield* Clock.currentTimeMillis) - ANSWERED_AFTER;
    yield* connection.adapter.history(thread, { direction: "forward", from: lastId }).pipe(
      Stream.filter(({ timestamp }) => DateTime.toEpochMillis(timestamp) >= since),
      Stream.take(MOST_MESSAGES),
      Stream.runForEach((message) => heard(connection, { _tag: "MessageCreated", thread, kind, message, raw: null })),
    );
  });

  /** Each time that a connection is heard again. */
  return (connection: ChatConnection) =>
    connection.status.pipe(
      Stream.map(({ state }) => state._tag === "Well"),
      Stream.changes,
      Stream.filter((isHeard) => isHeard),
      Stream.runForEach(() =>
        Effect.gen(function* () {
          if (!connection.adapter.descriptor.capabilities.has("history")) {
            return;
          }
          yield* Effect.forEach(
            yield* throughOutages(ask(store.ties.since(connection.id, TIED_DAYS))),
            (tie) =>
              readAt(connection, tie).pipe(
                // BOUNDARY: History recovery is best effort per tie; even a broken adapter must not stop recovery for other ties.
                Effect.catchCause((cause) =>
                  Effect.logWarning("What a chat said meanwhile was not read", {
                    table: "ties",
                    row: tie.id,
                    error: cause,
                  }),
                ),
              ),
            { discard: true },
          );
        }),
      ),
    );
});
