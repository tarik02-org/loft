import { ask, rows, uuid } from "@loft/database/Store";
import { now, timeOf } from "@loft/database/time";
import { ChatMessage } from "effect/chat/ChatMessage";
import * as ChatThread from "effect/chat/ChatThread";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import * as Stream from "effect/Stream";

import type { StoredBot } from "./BotStore.ts";
import { MessageStore } from "./MessageStore.ts";
import type { Messages } from "./MessageStore.ts";
import { BEFORE, chainsOf, chatAt, placeOf } from "./places.ts";

/** Of one chat, so that nobody fills the disk: more than people write in years. */
const MOST_KEPT = 100_000;
const PAGE = 50;

/** With its times as texts. */
const Stored = Schema.toCodecJson(ChatMessage);
const encode = Schema.encodeEffect(Schema.fromJsonString(Stored));
const asMessages = rows(Schema.Struct({ content: Stored }));
const asPlaces = rows(Schema.Struct({ place: Schema.String }));
const asIds = rows(Schema.Struct({ id: Schema.String }));

const messagesOf = (sql: SqlClient.SqlClient, { id: bot, keptDays }: Pick<StoredBot, "id" | "keptDays">): Messages => {
  const own = sql`bot_id = ${uuid(bot)}`;
  const ofChat = (thread: ChatThread.ChatThread) => sql`${own} AND chat_id = ${placeOf(thread)?.chatId ?? ""}`;
  const one = (thread: ChatThread.ChatThread, id: string) =>
    sql`${ofChat(thread)} AND message_id = ${Number(id)}::bigint`;
  /** A chain has the message that it began with, which stands in the chat itself. */
  const within = (thread: ChatThread.ChatThread) => {
    const rootId = placeOf(thread)?.rootId;
    return rootId === undefined
      ? sql`${ofChat(thread)} AND place = ${thread.id}`
      : sql`${ofChat(thread)} AND (place = ${thread.id} OR message_id = ${Number(rootId)}::bigint)`;
  };

  const page = (where: Statement.Fragment, isBackward: boolean, from: string | undefined) =>
    ask(
      asMessages(sql`
        SELECT content FROM plugin_telegram.messages
        WHERE ${where} AND ${
          from === undefined
            ? sql`true`
            : isBackward
              ? sql`message_id < ${Number(from)}::bigint`
              : sql`message_id > ${Number(from)}::bigint`
        }
        ORDER BY message_id ${isBackward ? sql`DESC` : sql`ASC`} LIMIT ${PAGE}
      `),
    ).pipe(Effect.map((found) => found.map(({ content }) => content)));

  const pages = (where: Statement.Fragment, isBackward: boolean, from?: string) =>
    Stream.paginate(from, (after) =>
      Effect.map(
        page(where, isBackward, after),
        (found) => [found, found.length < PAGE ? Option.none() : Option.some(found.at(-1)?.id)] as const,
      ),
    );

  return {
    keep: Effect.fn("Telegram.keep")(function* (message: ChatMessage) {
      const { thread, id, author, timestamp } = message;
      const content = yield* Effect.orDie(encode(message));
      yield* ask(sql`
        INSERT INTO plugin_telegram.messages (bot_id, chat_id, message_id, place, author_id, said_at, content)
        SELECT id, ${placeOf(thread)?.chatId ?? ""}, ${Number(id)}::bigint, ${thread.id}, ${author.id},
          ${timeOf(DateTime.toEpochMillis(timestamp))}, ${content}::text::jsonb
        FROM plugin_telegram.bots WHERE id = ${uuid(bot)}
        ON CONFLICT (bot_id, chat_id, message_id) DO UPDATE SET content = excluded.content
      `);
    }),
    reword: (thread: ChatThread.ChatThread, id: string, text: string) =>
      Effect.asVoid(
        ask(sql`
          UPDATE plugin_telegram.messages SET content = jsonb_set(content, '{text}', to_jsonb(${text}::text))
          WHERE ${one(thread, id)}
        `),
      ),
    beginsChain: (thread: ChatThread.ChatThread, id: string, chain: ChatThread.ChatThread) =>
      Effect.asVoid(ask(sql`UPDATE plugin_telegram.messages SET place = ${chain.id} WHERE ${one(thread, id)}`)),
    forget: (thread: ChatThread.ChatThread, id: string) =>
      Effect.asVoid(ask(sql`DELETE FROM plugin_telegram.messages WHERE ${one(thread, id)}`)),
    find: (thread: ChatThread.ChatThread, id: string) =>
      Effect.map(
        ask(asMessages(sql`SELECT content FROM plugin_telegram.messages WHERE ${one(thread, id)}`)),
        ([found]) => found?.content,
      ),
    placeOfMessage: (thread: ChatThread.ChatThread, id: string) =>
      Effect.map(ask(asPlaces(sql`SELECT place FROM plugin_telegram.messages WHERE ${one(thread, id)}`)), ([found]) =>
        found === undefined ? undefined : ChatThread.make(thread.platform, found.place),
      ),
    lastOfOthers: (thread: ChatThread.ChatThread, self: string) =>
      Effect.map(
        ask(
          asIds(sql`
            SELECT message_id::text AS id FROM plugin_telegram.messages
            WHERE ${within(thread)} AND author_id <> ${self} ORDER BY message_id DESC LIMIT 1
          `),
        ),
        ([found]) => found?.id,
      ),
    lastBy: (userId: string) =>
      Effect.map(
        ask(
          asMessages(sql`
            SELECT content FROM plugin_telegram.messages WHERE ${own} AND author_id = ${userId}
            ORDER BY said_at DESC LIMIT 1
          `),
        ),
        ([found]) => found?.content,
      ),
    history: (thread: ChatThread.ChatThread, direction: "backward" | "forward", from?: string) =>
      pages(within(thread), direction === "backward", from),
    talk: (chat: ChatThread.ChatThread) =>
      pages(sql`${ofChat(chat)} AND (place = ${chat.id} OR starts_with(place, ${chainsOf(chat)}))`, true),
    move: ({ from, to }) => {
      const place = sql`CASE WHEN place = ${from} THEN ${to} ELSE
        ${chainsOf(chatAt(to))} || (substr(place, ${chainsOf(chatAt(from)).length + 1}::int)::bigint - ${BEFORE}::bigint) END`;
      return Effect.asVoid(
        ask(sql`
          UPDATE plugin_telegram.messages m SET chat_id = ${to}, message_id = n.id, place = n.place,
            content = m.content || jsonb_build_object('id', n.id::text)
              || jsonb_build_object('thread', m.content -> 'thread' || jsonb_build_object('id', n.place))
              || CASE WHEN m.content ? 'replyTo' THEN jsonb_build_object('replyTo', m.content -> 'replyTo' ||
                jsonb_build_object('messageId', ((m.content #>> '{replyTo,messageId}')::bigint - ${BEFORE}::bigint)::text))
                ELSE '{}' END
          FROM (
            SELECT message_id AS old, message_id - ${BEFORE}::bigint AS id, ${place} AS place
            FROM plugin_telegram.messages WHERE ${own} AND chat_id = ${from}
          ) n
          WHERE m.bot_id = ${uuid(bot)} AND m.chat_id = ${from} AND m.message_id = n.old
        `),
      );
    },
    forgetOld: Effect.flatMap(now, (time) =>
      Effect.asVoid(
        ask(sql`
          DELETE FROM plugin_telegram.messages WHERE ${own} AND (chat_id, message_id) IN (
            SELECT chat_id, message_id FROM (
              SELECT chat_id, message_id, said_at,
                row_number() OVER (PARTITION BY chat_id ORDER BY message_id DESC) AS nth
              FROM plugin_telegram.messages WHERE ${own}
            ) AS counted
            WHERE nth > ${MOST_KEPT} OR said_at < ${time} - make_interval(days => ${keptDays}::int)
          )
        `),
      ),
    ),
  };
};

export const MessageStoreLive = Layer.effect(
  MessageStore,
  Effect.map(SqlClient.SqlClient, (sql) => {
    const of = (bot: Pick<StoredBot, "id" | "keptDays">) => messagesOf(sql, bot);

    return MessageStore.of({ of });
  }),
);
