import { ask, rows, uuid } from "@loft/database/Store";
import { now } from "@loft/database/time";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import { BotGroup } from "../Bot.ts";
import type { BotId } from "../Bot.ts";
import { GroupStore, StoredGroup } from "./GroupStore.ts";

const asGroups = rows(StoredGroup);
const asBotGroups = rows(BotGroup);

const make = Effect.map(SqlClient.SqlClient, (sql) => {
  const one = (bot: BotId, chatId: string) => sql`bot_id = ${uuid(bot)} AND chat_id = ${chatId}`;
  return GroupStore.of({
    list: (bot) =>
      ask(
        asGroups(sql`
          SELECT chat_id AS "chatId", name, is_kept AS "isKept" FROM plugin_telegram.groups
          WHERE bot_id = ${uuid(bot)} ORDER BY joined_at, chat_id
        `),
      ),
    put: (bot, { chatId, name }) =>
      Effect.flatMap(now, (time) =>
        Effect.asVoid(
          ask(sql`
            INSERT INTO plugin_telegram.groups (bot_id, chat_id, name, joined_at)
            SELECT id, ${chatId}, ${name}, ${time} FROM plugin_telegram.bots WHERE id = ${uuid(bot)}
            ON CONFLICT (bot_id, chat_id) DO UPDATE SET name = excluded.name
          `),
        ),
      ),
    move: (bot, { from, to }) =>
      Effect.asVoid(
        ask(sql`
          WITH before AS (DELETE FROM plugin_telegram.groups WHERE ${one(bot, from)} RETURNING *)
          INSERT INTO plugin_telegram.groups AS g (bot_id, chat_id, name, is_kept, joined_at)
          SELECT bot_id, ${to}, name, is_kept, joined_at FROM before
          ON CONFLICT (bot_id, chat_id) DO UPDATE SET is_kept = g.is_kept OR excluded.is_kept
        `),
      ),
    remove: (bot, chatId) => Effect.asVoid(ask(sql`DELETE FROM plugin_telegram.groups WHERE ${one(bot, chatId)}`)),
    allow: (bot, chatId, isAllowed) =>
      Effect.asVoid(ask(sql`UPDATE plugin_telegram.groups SET is_kept = ${isAllowed} WHERE ${one(bot, chatId)}`)),
    shown: (bot) =>
      ask(
        asBotGroups(sql`
          SELECT chat_id AS "chatId", name, (
            SELECT count(*)::int FROM plugin_telegram.messages m WHERE m.bot_id = g.bot_id AND m.chat_id = g.chat_id
          ) AS kept
          FROM plugin_telegram.groups g WHERE bot_id = ${uuid(bot)} ORDER BY name, chat_id
        `),
      ),
    forget: (bot, chatId) => Effect.asVoid(ask(sql`DELETE FROM plugin_telegram.messages WHERE ${one(bot, chatId)}`)),
  });
});

export const GroupStoreLive = Layer.effect(GroupStore, make);
