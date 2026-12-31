import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import type { BotId } from "../Bot.ts";
import { GroupStore } from "./GroupStore.ts";
import type { StoredGroup } from "./GroupStore.ts";
import type { MessageTables } from "./MessageStoreTest.ts";

export interface GroupRow extends StoredGroup {
  readonly bot: BotId;
}
export interface GroupTables extends MessageTables {
  /** In the order in which the bots came to them. */
  readonly groups: Map<string, GroupRow>;
}

const nameOf = (bot: BotId, chatId: string) => `${bot} ${chatId}`;

/** `GroupStore` in memory, for these bots and what they have heard. */
export const groupStoreTest = ({ bots, messages, groups }: GroupTables) => {
  const ofBot = (id: BotId) => [...groups.values()].filter(({ bot }) => bot === id);
  const saidIn = (id: BotId, chat: string) =>
    [...messages].filter(([, { bot, chatId }]) => bot === id && chatId === chat);
  return Layer.succeed(GroupStore, {
    list: (id) => Effect.sync(() => ofBot(id).map(({ bot: _bot, ...group }) => group)),
    put: (bot, group) =>
      Effect.sync(() => {
        if (bots.has(bot)) {
          const name = nameOf(bot, group.chatId);
          groups.set(name, { bot, isKept: false, ...groups.get(name), ...group });
        }
      }),
    move: (bot, { from, to }) =>
      Effect.sync(() => {
        const before = groups.get(nameOf(bot, from));
        if (before !== undefined) {
          const now = groups.get(nameOf(bot, to)) ?? { ...before, chatId: to };
          groups.delete(nameOf(bot, from));
          groups.set(nameOf(bot, to), { ...now, isKept: now.isKept || before.isKept });
        }
      }),
    remove: (bot, chatId) => Effect.sync(() => void groups.delete(nameOf(bot, chatId))),
    allow: (bot, chatId, isKept) =>
      Effect.sync(() => {
        const group = groups.get(nameOf(bot, chatId));
        if (group !== undefined) {
          groups.set(nameOf(bot, chatId), { ...group, isKept });
        }
      }),
    shown: (bot) =>
      Effect.sync(() =>
        ofBot(bot)
          .toSorted((one, other) => one.name.localeCompare(other.name))
          .map(({ chatId, name }) => ({ chatId, name, kept: saidIn(bot, chatId).length })),
      ),
    forget: (bot, chatId) =>
      Effect.sync(() => {
        for (const [name] of saidIn(bot, chatId)) {
          messages.delete(name);
        }
      }),
  });
};
