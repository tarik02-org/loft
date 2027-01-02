import { rows, uuid } from "@loft/database/Store";
import { now, timeOf } from "@loft/database/time";
import type { ThreadId } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import type { ConnectionId } from "../../contract/Chat.ts";
import { KNOWN_DAYS } from "./messages.ts";
import { TieId } from "./ties.ts";
import type { Tie } from "./ties.ts";

export const MarkId = Schema.String.pipe(Schema.brand("MarkId"));
export type MarkId = typeof MarkId.Type;
/** A message of a place that an agent was told of. */
export const Mark = Schema.Struct({
  /** What it is called in the text for the agent. */
  id: MarkId,
  tieId: TieId,
  messageId: Schema.String,
  authorId: Schema.String,
});
export type Mark = typeof Mark.Type;

export interface NewMark {
  readonly messageId: string;
  readonly authorId: string;
  /** For people. None for the owner. */
  readonly author: string | null;
  /** What Loft calls it, if somebody has said it to the agent. */
  readonly heardId?: string;
}

/** A message that the agent had, and what it says by now. */
const Changed = Schema.Struct({
  id: MarkId,
  /** Of its place. */
  called: Schema.String,
  tieId: TieId,
  heardId: Schema.String,
  words: Schema.String,
});
export type Changed = typeof Changed.Type;

const asMarks = rows(Mark);
const asHeard = rows(Schema.Struct({ tieId: TieId, heardId: Schema.String }));
const asChanged = rows(Changed);
const asIds = rows(Schema.Struct({ id: Schema.String }));
const encodeNew = Schema.encodeEffect(
  Schema.fromJsonString(
    Schema.Array(
      Schema.Struct({
        messageId: Schema.String,
        authorId: Schema.String,
        author: Schema.NullOr(Schema.String),
        heardId: Schema.optionalKey(Schema.String),
      }),
    ),
  ),
);

/** The short numbers by which agents speak of messages, as those of services are long. */
export const makeMarks = Effect.fn("makeMarks")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const mark = sql`
    m.id::text, m.tie_id::text AS "tieId", m.message_id AS "messageId", m.author_id AS "authorId"
  `;
  return {
    /** Answers with what each is called, by its ID. One that has a number keeps it. */
    add: Effect.fn("Marks.add")(function* (tie: TieId, all: ReadonlyArray<NewMark>) {
      if (all.length === 0) {
        return new Map<string, MarkId>();
      }
      const json = yield* Effect.orDie(encodeNew(all));
      const found = yield* sql`
        INSERT INTO plugin_chat.marks AS m (tie_id, message_id, author_id, author, heard_id, made_at)
        SELECT DISTINCT ON (one."messageId") ${uuid(tie)}, one."messageId", one."authorId", one.author, one."heardId",
          ${yield* now}
        FROM jsonb_to_recordset(${json}::text::jsonb)
          AS one("messageId" text, "authorId" text, author text, "heardId" uuid)
        ORDER BY one."messageId", one."heardId" NULLS LAST
        ON CONFLICT (tie_id, message_id) DO UPDATE SET heard_id = coalesce(excluded.heard_id, m.heard_id),
          words = CASE WHEN excluded.heard_id IS NULL THEN m.words END
        RETURNING ${mark}
      `.pipe(asMarks);
      return new Map(found.map(({ id, messageId }) => [messageId, id]));
    }),
    /** As an agent calls it, which may be anything. */
    named: (name: string) =>
      /^\d{1,18}$/.test(name)
        ? Effect.map(
            sql`SELECT ${mark} FROM plugin_chat.marks m WHERE m.id = ${name}::bigint`.pipe(asMarks),
            ([found]) => found,
          )
        : Effect.undefined,
    /** Of what somebody has said to an agent in a place. */
    heardAs: (tie: TieId, heardId: string) =>
      Effect.map(
        sql`
          SELECT ${mark} FROM plugin_chat.marks m WHERE m.heard_id = ${uuid(heardId)} AND m.tie_id = ${uuid(tie)}
        `.pipe(asMarks),
        ([found]) => found,
      ),
    /** What somebody has said to an agent, by what the service calls it, and its place or the channel that this is in. */
    saidIn: (id: ConnectionId, place: string, messageId: string) =>
      Effect.map(
        sql`
          SELECT m.tie_id::text AS "tieId", m.heard_id::text AS "heardId"
          FROM plugin_chat.marks m JOIN plugin_chat.ties t ON t.id = m.tie_id
          WHERE t.connection_id = ${id} AND m.message_id = ${messageId} AND m.heard_id IS NOT NULL
            AND ${place} IN (t.place, coalesce(t.channel, t.place))
          -- One that was handed on is with the thread that got it last.
          ORDER BY m.id DESC LIMIT 1
        `.pipe(asHeard),
        ([found]) => found,
      ),
    /** Whether an agent was told of something that somebody has written in one of these places. */
    hasWritten: (id: ConnectionId, places: ReadonlyArray<string>, userId: string) =>
      Effect.map(
        sql`
          SELECT 1 FROM plugin_chat.marks m JOIN plugin_chat.ties t ON t.id = m.tie_id
          WHERE t.connection_id = ${id} AND t.place = ANY(${places}::text[]) AND m.author_id = ${userId} LIMIT 1
        `,
        (found) => found.length > 0,
      ),
    /** Whether the last so many that somebody has said to an agent in a channel are all of bots, and since then. */
    areOfBots: (id: ConnectionId, channel: string, most: number, since: number) =>
      Effect.map(
        sql`
          SELECT 1 FROM (
            SELECT h.asker #>> '{who,isBot}' AS is_bot FROM plugin_chat.marks m JOIN plugin_chat.ties t ON t.id = m.tie_id
            JOIN plugin_chat.messages h ON h.id = m.heard_id
            WHERE t.connection_id = ${id} AND coalesce(t.channel, t.place) = ${channel} AND m.made_at > ${timeOf(since)}
            ORDER BY m.id DESC LIMIT ${most}
          ) last WHERE last.is_bot = 'true' HAVING count(*) = ${most}
        `,
        (found) => found.length > 0,
      ),
    /** Which of these messages of a channel a thread was told of, wherever there. */
    toldIn: (
      { connectionId, channel, threadId }: Pick<Tie, "connectionId" | "channel" | "threadId">,
      messageIds: ReadonlyArray<string>,
    ) =>
      Effect.map(
        sql`
          SELECT m.message_id AS id FROM plugin_chat.marks m JOIN plugin_chat.ties t ON t.id = m.tie_id
          WHERE t.connection_id = ${connectionId} AND t.thread_id = ${uuid(threadId)}
            AND coalesce(t.channel, t.place) = ${channel} AND m.message_id = ANY(${messageIds}::text[])
        `.pipe(asIds),
        (found) => new Set(found.map(({ id }) => id)),
      ),
    /** What one says by now that the agent had with other words. */
    changed: Effect.fn("Marks.changed")(function* (tie: TieId, heardId: string, words: string) {
      yield* sql`
        UPDATE plugin_chat.marks SET words = ${words}, changed_at = ${yield* now}
        WHERE tie_id = ${uuid(tie)} AND heard_id = ${uuid(heardId)}
      `;
    }),
    /** Those of a thread, the last ones that were changed first. */
    changedIn: (id: ThreadId) =>
      asChanged(sql`
        SELECT m.id::text, coalesce(t.called, 'a chat') AS called, m.tie_id::text AS "tieId", m.heard_id::text AS "heardId",
          m.words
        FROM plugin_chat.marks m JOIN plugin_chat.ties t ON t.id = m.tie_id
        WHERE t.thread_id = ${uuid(id)} AND m.words IS NOT NULL AND m.heard_id IS NOT NULL
        ORDER BY m.changed_at DESC, m.id
      `),
    /** An agent that speaks of a message does so soon. */
    forgetOld: Effect.flatMap(now, (time) =>
      Effect.asVoid(sql`
        DELETE FROM plugin_chat.marks m WHERE m.made_at < ${time} - make_interval(days => ${KNOWN_DAYS}::int)
          AND NOT EXISTS (SELECT 1 FROM plugin_chat.replies r WHERE r.mark_id = m.id)
          AND NOT EXISTS (SELECT 1 FROM plugin_chat.reply_forwards f WHERE f.mark_id = m.id)
      `),
    ),
  };
});
