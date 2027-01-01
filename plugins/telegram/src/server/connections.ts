import { WELL } from "@loft/domain/ConnectionStatus";
import type { ConnectionFact, ConnectionState, ConnectionStatus } from "@loft/domain/ConnectionStatus";
import { Connections } from "@loft/plugin-chat/contract/Connections";
import type { ChatChanges, ChatConnection } from "@loft/plugin-chat/contract/Connections";
import { makeListener } from "@loft/plugin-chat/contract/connectionRows";
import { putEach } from "@loft/plugin-chat/contract/putEach";
import { whileThere } from "@loft/plugin/Others";
import { makeLiveness } from "@loft/plugin/server/Liveness";
import type { ChatHandler } from "effect/chat/ChatHandler";
import type { Handler } from "effect/chat/ChatInteraction";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import { connectionOf, PLUGIN } from "../Bot.ts";
import type { BotId } from "../Bot.ts";
import { makeBot } from "./bot.ts";
import { Bots } from "./Bots.ts";
import { BotStore } from "./BotStore.ts";
import type { StoredBot } from "./BotStore.ts";
import { listenByPolling } from "./polling.ts";

const stateOf = ({ isHeard, problem, needsPerson }: StoredBot): ConnectionState =>
  isHeard
    ? WELL
    : problem !== null && needsPerson
      ? { _tag: "Broken", says: "Not working", why: problem, needsPerson: true }
      : { _tag: "Busy", says: problem === null ? "Connecting" : "Reconnecting" };

/** Where it hears less than people expect. A person can do without it, so it is no trouble. */
const PRIVACY: ConnectionFact = {
  name: "In groups",
  value: {
    _tag: "Text",
    text: "Hears only replies to it. For mentions, turn off Group Privacy with @BotFather, and add it to the group again.",
    since: null,
  },
};

/** Each bot as a connection for chats, for as long as somebody has such. */
export const connections = whileThere(
  Connections,
  Layer.effectDiscard(
    Effect.gen(function* () {
      const bots = yield* Bots;
      // Telegram refuses two at once, so the second waits. What comes twice is known again.
      const listen = yield* makeListener(PLUGIN, yield* BotStore);
      /** Goes up whenever something else is known of one that this server hears. */
      const news = yield* SubscriptionRef.make(0);
      const liveness = makeLiveness<BotId>(SubscriptionRef.update(news, (count) => count + 1));

      const statusOf = (stored: StoredBot): ConnectionStatus => ({
        state: stateOf(stored),
        facts: [
          ...liveness.factsOf(stored.id, { heard: "Last message", up: ["Telegram", "Connected"] }),
          ...(stored.hearsMentions ? [] : [PRIVACY]),
        ],
      });

      const put = Effect.fnUntraced(function* (stored: StoredBot) {
        const { id, username, zoneId } = stored;
        const { telegram, messages, isNow, take, findMoved, ...bot } = yield* makeBot(stored);
        const connection: ChatConnection = {
          ...bot,
          id: connectionOf(stored),
          name: `@${username}`,
          serviceName: "Telegram",
          zoneId,
          listen: Effect.gen(function* () {
            const takers = yield* Effect.context<ChatHandler | ChatChanges | Handler>();
            return yield* listen(
              id,
              listenByPolling({
                telegram,
                take: (taken) => Effect.andThen(liveness.heard(id), Effect.provideContext(take(taken), takers)),
                isNow: (account) =>
                  Effect.all(
                    [
                      isNow(account),
                      bots.isNow(id, account),
                      messages.forgetOld,
                      Effect.provideContext(findMoved, takers),
                    ],
                    { discard: true },
                  ),
                answered: Effect.suspend(() =>
                  liveness.isUp(id) ? Effect.void : Effect.andThen(liveness.up(id), bots.heard(id)),
                ),
                troubled: (trouble) => Effect.andThen(liveness.down(id, trouble.problem), bots.notHeard(id, trouble)),
              }).pipe(Effect.ensuring(liveness.forget(id))),
            );
          }),
          status: Stream.zipLatestWith(bots.changes, SubscriptionRef.changes(news), (all) =>
            statusOf(all.find((one) => one.id === id) ?? stored),
          ).pipe(Stream.changes),
        };
        yield* Connections.put(connection);
      });

      yield* putEach(bots.changes, (stored) =>
        put(stored).pipe(Effect.catchDefect((defect) => Effect.logError("A bot of Telegram is not there", { defect }))),
      );
    }),
  ),
);
