import { makeFitting, millisOf, rows, uuid } from "@loft/database/Store";
import { now, timeOf } from "@loft/database/time";
import type { ThreadId } from "@loft/domain/Thread";
import { Known } from "@loft/domain/Who";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { ConnectionId } from "../../contract/Chat.ts";
import { KNOWN_DAYS } from "./messages.ts";

/** By which an agent speaks of somebody who was turned away. */
export const LineId = Schema.String.pipe(Schema.brand("LineId"));
export type LineId = typeof LineId.Type;

/** Somebody who has written to the bot and may have nothing done. */
export const TurnedAway = Schema.Struct({
  who: Known,
  /** Where an answer to them goes: where they wrote, below their message if that was in a channel. */
  place: Schema.String,
  /** What people call that. */
  called: Schema.String,
  text: Schema.String,
});
export type TurnedAway = typeof TurnedAway.Type;

const Told = Schema.Struct({ id: LineId, connectionId: ConnectionId, at: Schema.Finite, ...TurnedAway.fields });
/** The same with when that was. */
export type ToldAway = typeof Told.Type;

export interface NewLine {
  readonly messageId: string;
  readonly words: string;
  readonly turnedAway?: TurnedAway;
}

const asWords = rows(Schema.Struct({ messageId: Schema.String, words: Schema.String }));
const encodeAway = Schema.encodeEffect(Schema.fromJsonString(TurnedAway));

/** What Loft has written to the owner itself, and of whom. */
export const makeLines = Effect.fn("makeLines")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const fitting = (yield* makeFitting())("lines", Told);
  const away = sql`
    l.id::text, l.connection_id AS "connectionId", ${millisOf(sql, "l.made_at")} AS at, l.turned_away->'who' AS who, l.turned_away->>'place' AS place,
    l.turned_away->>'called' AS called, l.turned_away->>'text' AS text
  `;
  return {
    add: Effect.fn("Lines.add")(function* (id: ConnectionId, { messageId, words, turnedAway }: NewLine) {
      const json = turnedAway === undefined ? null : yield* Effect.orDie(encodeAway(turnedAway));
      yield* sql`
        INSERT INTO plugin_chat.lines (connection_id, message_id, words, made_at, turned_away)
        VALUES (${id}, ${messageId}, ${words}, ${yield* now}, ${json}::text::jsonb)
        ON CONFLICT DO NOTHING
      `;
    }),
    /** The one of these messages that is a line of Loft; the first in this order if there are several. */
    among: (id: ConnectionId, messageIds: ReadonlyArray<string>) =>
      messageIds.length === 0
        ? Effect.undefined
        : Effect.map(
            sql`
              SELECT message_id AS "messageId", words FROM plugin_chat.lines
              WHERE connection_id = ${id} AND message_id = ANY(${messageIds}::text[])
              ORDER BY array_position(${messageIds}::text[], message_id) LIMIT 1
            `.pipe(asWords),
            ([found]) => found,
          ),
    /** Whether the owner was told of somebody since then, and has not had them answered. */
    isTold: (id: ConnectionId, userId: string, since: number) =>
      Effect.map(
        sql`
          SELECT 1 FROM plugin_chat.lines WHERE connection_id = ${id} AND turned_away->'who'->>'id' = ${userId}
            AND made_at > ${timeOf(since)} AND answered_at IS NULL LIMIT 1
        `,
        (found) => found.length > 0,
      ),
    /** Those that no thread knows of yet, the first one first. From now on this one does. */
    tellAway: Effect.fn("Lines.tellAway")(function* (id: ConnectionId, threadId: ThreadId) {
      const found = yield* fitting(sql`
        WITH told AS (
          UPDATE plugin_chat.lines SET told_to = ${uuid(threadId)}
          WHERE connection_id = ${id} AND turned_away IS NOT NULL AND told_to IS NULL AND answered_at IS NULL
          RETURNING *
        )
        SELECT ${away} FROM told l
      `);
      return found.toSorted((one, other) => one.at - other.at);
    }),
    /** Somebody of whom a thread knows, by the number that it has for them. */
    away: (threadId: ThreadId, name: string) =>
      /^\d{1,18}$/.test(name)
        ? Effect.map(
            fitting(sql`
              SELECT ${away} FROM plugin_chat.lines l
              WHERE l.id = ${name}::bigint AND l.told_to = ${uuid(threadId)} AND l.turned_away IS NOT NULL
            `),
            ([found]) => found,
          )
        : Effect.undefined,
    /** Answers whether nobody has written back to them yet: whoever asks does so now. */
    takeAnswer: Effect.fn("Lines.takeAnswer")(function* (id: LineId) {
      const taken = yield* sql`
        UPDATE plugin_chat.lines SET answered_at = ${yield* now} WHERE id = ${id}::bigint AND answered_at IS NULL
        RETURNING id
      `;
      return taken.length > 0;
    }),
    /** It did not get there, and may be written anew. */
    giveBack: Effect.fn("Lines.giveBack")(function* (id: LineId) {
      yield* sql`UPDATE plugin_chat.lines SET answered_at = NULL WHERE id = ${id}::bigint`;
    }),
    forgetOld: Effect.flatMap(now, (time) =>
      Effect.asVoid(sql`
        DELETE FROM plugin_chat.lines WHERE made_at < ${time} - make_interval(days => ${KNOWN_DAYS}::int)
      `),
    ),
  };
});
