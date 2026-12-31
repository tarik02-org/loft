import { keepLooking } from "@loft/utils/keepLooking";
import type { ChatGroup } from "@loft/plugin-chat/contract/Connections";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import type { BotId } from "../Bot.ts";
import { GroupStore } from "./GroupStore.ts";
import type { MovedGroup } from "./GroupStore.ts";
import { chatAt } from "./places.ts";

/** Another server may hear the bot. */
const LOOK_AGAIN = "10 seconds";

/** The groups that one bot is in, and which of them the person has allowed. */
export const makeGroups = Effect.fn("makeGroups")(function* (bot: BotId) {
  const store = yield* GroupStore;
  const list = store.list(bot);
  const now = yield* SubscriptionRef.make(yield* list);
  const look = Effect.flatMap(list, (all) => SubscriptionRef.set(now, all));
  yield* keepLooking({
    round: Effect.as(look, LOOK_AGAIN),
    news: Effect.never,
    broken: "The groups of a bot were not looked for",
    afterBroken: LOOK_AGAIN,
  }).pipe(Effect.forkScoped);

  return {
    joined: SubscriptionRef.changes(now).pipe(
      Stream.map((all): ReadonlyArray<ChatGroup> => all.map(({ chatId, name }) => ({ thread: chatAt(chatId), name }))),
      Stream.changes,
    ),
    isKept: (chatId: string) =>
      Effect.map(SubscriptionRef.get(now), (all) => all.some((one) => one.chatId === chatId && one.isKept)),
    /** It is in this one, by this name: Telegram says it when it joins, and with each message. */
    isIn: Effect.fnUntraced(function* (chatId: string, name: string) {
      const known = (yield* SubscriptionRef.get(now)).find((one) => one.chatId === chatId);
      if (known?.name === name) {
        return;
      }
      yield* store.put(bot, { chatId, name });
      yield* look;
    }),
    ids: Effect.map(SubscriptionRef.get(now), (all) => all.map(({ chatId }) => chatId)),
    hasMoved: (group: MovedGroup) => Effect.andThen(store.move(bot, group), look),
    /** Whoever brings it back there later has the person asked again. */
    hasLeft: (chatId: string) => Effect.andThen(store.remove(bot, chatId), look),
    allow: (chatId: string, isAllowed: boolean) => Effect.andThen(store.allow(bot, chatId, isAllowed), look),
  };
});
