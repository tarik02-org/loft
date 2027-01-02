import { makeFitting, millisOf, rows, uuid } from "@loft/database/Store";
import { now } from "@loft/database/time";
import { inserted } from "@loft/database/statements";
import { LevelId } from "@loft/domain/LevelId";
import { Known } from "@loft/domain/Who";
import { MessageCreated } from "effect/chat/ChatEvent";
import type { ChatMessage } from "effect/chat/ChatMessage";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { ConnectionId } from "../../contract/Chat.ts";
import { asIds, asTimes, saidAt } from "./columns.ts";
import { TieId } from "./ties.ts";

/** With its times as texts. */
export const StoredEvent = Schema.toCodecJson(MessageCreated);

/** A message that Loft has heard and not given to a thread yet. */
export const HeardMessage = Schema.Struct({
  id: Schema.String,
  connectionId: ConnectionId,
  event: StoredEvent,
  tries: Schema.Int,
  /** Goes up whenever its writer changes it. */
  version: Schema.Int,
  /** Set for one that a thread had by this place, and that comes again with other words. */
  again: Schema.NullOr(TieId),
});
export type HeardMessage = typeof HeardMessage.Type;

/** For whom an agent works because of a message. */
const Asker = Schema.Struct({ who: Known, levels: Schema.NonEmptyArray(LevelId) });
export type Asker = typeof Asker.Type;

const asAskers = rows(Schema.Struct({ connectionId: ConnectionId, asker: Schema.NullOr(Asker) }));
const encodeAsker = Schema.encodeEffect(Schema.fromJsonString(Asker));
export const encodeEvent = Schema.encodeEffect(Schema.fromJsonString(StoredEvent));

/** Of one that comes again as it was changed at a time, which the service names. */
export const againKey = (key: string, at: string): string => `${key}/edited/${at}`;

/** For how many days a message is known again. */
export const KNOWN_DAYS = 30;

/** What was heard: kept until a thread has it, and known again for a while. */
export const makeMessages = Effect.fn("makeMessages")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const fitting = (yield* makeFitting())("messages", HeardMessage);

  /** By the key that it was heard with first. */
  const isOne = (id: ConnectionId, key: string) =>
    sql`connection_id = ${id} AND (key = ${key} OR starts_with(key, ${againKey(key, "")}))`;

  return {
    /** Once for each key, however often it is heard, and by how many servers. */
    keep: Effect.fn("Messages.keep")(function* (
      id: ConnectionId,
      key: string,
      event: MessageCreated,
      again: TieId | null = null,
    ) {
      const json = yield* Effect.orDie(encodeEvent(event));
      yield* sql`
        INSERT INTO plugin_chat.messages (connection_id, key, content, said_at, again, next_at)
        VALUES (${id}, ${key}, ${json}::text::jsonb, ${saidAt(event.message)}, ${again}::uuid, ${yield* now})
        ON CONFLICT DO NOTHING
      `;
    }),
    /** Gives one that no thread has yet its new words, also where it is there again. Answers whether there was one. */
    reword: Effect.fn("Messages.reword")(function* (id: ConnectionId, key: string, event: MessageCreated) {
      const json = yield* Effect.orDie(encodeEvent(event));
      const reworded = yield* sql`
        UPDATE plugin_chat.messages SET content = ${json}::text::jsonb, version = version + 1
        WHERE ${isOne(id, key)} AND next_at IS NOT NULL RETURNING id
      `;
      return reworded.length > 0;
    }),
    /** No thread gets one that none has yet. Answers whether there was one. */
    drop: Effect.fn("Messages.drop")(function* (id: ConnectionId, key: string) {
      const dropped = yield* sql`
        UPDATE plugin_chat.messages SET next_at = NULL, content = NULL
        WHERE ${isOne(id, key)} AND next_at IS NOT NULL RETURNING id
      `;
      return dropped.length > 0;
    }),
    /** As one that is done already. Answers whether it was heard for the first time. */
    passOver: Effect.fn("Messages.passOver")(function* (id: ConnectionId, key: string, { message }: MessageCreated) {
      const isNew = yield* sql`
        INSERT INTO plugin_chat.messages (connection_id, key, said_at, next_at)
        VALUES (${id}, ${key}, ${saidAt(message)}, NULL) ON CONFLICT DO NOTHING RETURNING id
      `;
      return isNew.length > 0;
    }),
    /** Those whose time has come, in the order in which they were written. */
    waiting: Effect.flatMap(now, (time) =>
      fitting(sql`
        SELECT m.id::text, m.connection_id AS "connectionId", m.content AS event, m.tries, m.version,
          m.again::text FROM plugin_chat.messages m
        WHERE m.next_at <= ${time} ORDER BY m.said_at, m.id
      `),
    ),
    /** Whether it still waits with these words, and nobody else is at it until the transaction ends. */
    lock: ({ id, version }: Pick<HeardMessage, "id" | "version">) =>
      Effect.map(
        sql`
          SELECT 1 FROM plugin_chat.messages WHERE id = ${uuid(id)} AND next_at IS NOT NULL AND version = ${version} FOR UPDATE SKIP LOCKED
        `,
        (found) => found.length > 0,
      ),
    /** What it said is not kept twice. */
    done: Effect.fn("Messages.done")(function* (id: string) {
      yield* sql`UPDATE plugin_chat.messages SET next_at = NULL, content = NULL WHERE id = ${uuid(id)}`;
    }),
    setAsker: Effect.fn("Messages.setAsker")(function* (id: string, asker: Asker) {
      const json = yield* Effect.orDie(encodeAsker(asker));
      yield* sql`UPDATE plugin_chat.messages SET asker = ${json}::text::jsonb WHERE id = ${uuid(id)}`;
    }),
    /** With where they asked. None if it was the owner, or nobody knows any more. */
    askerOf: (id: string) =>
      Effect.map(
        sql`SELECT connection_id AS "connectionId", asker FROM plugin_chat.messages WHERE id = ${uuid(id)}`.pipe(
          asAskers,
        ),
        ([found]) =>
          found === undefined || found.asker === null
            ? undefined
            : { ...found.asker, connectionId: found.connectionId },
      ),
    /** What Loft calls a message that no thread had before. It is not kept. */
    rowOf: Effect.fn("Messages.rowOf")(function* (id: ConnectionId, key: string, message: ChatMessage) {
      const row = yield* sql`
        INSERT INTO plugin_chat.messages (connection_id, key, said_at, next_at)
        VALUES (${id}, ${key}, ${saidAt(message)}, NULL)
        ON CONFLICT (connection_id, key) DO UPDATE SET key = excluded.key RETURNING id::text
      `.pipe(asIds, inserted);
      return row.id;
    }),
    /** One that was heard so long ago does not come again. */
    forgetOld: Effect.flatMap(now, (time) =>
      Effect.asVoid(sql`
        DELETE FROM plugin_chat.messages
        WHERE next_at IS NULL AND said_at < ${time} - make_interval(days => ${KNOWN_DAYS}::int)
      `),
    ),
    later: Effect.fn("Messages.later")(function* (id: string, seconds: number) {
      yield* sql`
        UPDATE plugin_chat.messages SET tries = tries + 1, next_at = ${yield* now} + make_interval(secs => ${seconds}::int)
        WHERE id = ${uuid(id)} AND next_at IS NOT NULL
      `;
    }),
    nextAt: Effect.flatMap(now, (time) =>
      Effect.map(
        sql`SELECT ${millisOf(sql, "next_at")} AS at FROM plugin_chat.messages WHERE next_at > ${time} ORDER BY next_at LIMIT 1`.pipe(
          asTimes,
        ),
        ([next]) => next?.at,
      ),
    ),
  };
});
