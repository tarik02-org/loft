import { makeFitting, millisOf } from "@loft/database/Store";
import { now } from "@loft/database/time";
import type { ChatMessage } from "effect/chat/ChatMessage";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { ConnectionId } from "../../contract/Chat.ts";
import { asTimes, saidAt } from "./columns.ts";

/** What is to be read of a channel at a time, from its first message on. */
export const Bundle = Schema.Struct({
  connectionId: ConnectionId,
  place: Schema.String,
  /** By which it is known. It may be deleted there by now. */
  firstId: Schema.String,
  /** What was said before that is in no bundle, or was in the last one. In milliseconds since the epoch. */
  firstAt: Schema.Finite,
  tries: Schema.Int,
});
export type Bundle = typeof Bundle.Type;

/** Of one in which nothing is known to wait: it is behind a message that all before it went in with. */
export const AFTER = "after ";
export const afterOf = ({ id }: ChatMessage) => `${AFTER}${id}`;

/** Which channels are to be read together, and when. */
export const makeBundles = Effect.fn("makeBundles")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const bundle = sql`
    connection_id AS "connectionId", place, first_id AS "firstId", ${millisOf(sql, "first_at")} AS "firstAt", tries
  `;
  const fitting = (yield* makeFitting())("bundles", Bundle, "place");

  return {
    /** A bundle begins with its first message. What it says is not kept. */
    add: Effect.fn("Bundles.add")(function* (id: ConnectionId, place: string, message: ChatMessage, minutes: number) {
      yield* sql`
        INSERT INTO plugin_chat.bundles AS b (connection_id, place, first_id, first_at, due_at)
        VALUES (
          ${id}, ${place}, ${message.id}, ${saidAt(message)}, ${yield* now} + make_interval(mins => ${minutes}::int)
        )
        ON CONFLICT (connection_id, place) DO UPDATE SET
          first_id = CASE WHEN starts_with(b.first_id, ${AFTER}) THEN excluded.first_id ELSE b.first_id END,
          due_at = CASE WHEN starts_with(b.first_id, ${AFTER}) THEN excluded.due_at ELSE b.due_at END,
          first_at = least(b.first_at, excluded.first_at)
          -- An earlier one may be heard later.
          WHERE starts_with(b.first_id, ${AFTER}) OR excluded.first_at < b.first_at
      `;
    }),
    at: (id: ConnectionId, place: string) =>
      Effect.map(
        fitting(sql`SELECT ${bundle} FROM plugin_chat.bundles WHERE connection_id = ${id} AND place = ${place}`),
        ([found]) => found,
      ),
    /**
     * Has what waited go in with a message, and the bundle begin anew behind that. It stays there meanwhile: what was said
     * just now may have been heard before this, and would be in none. Answers whether it was still this one.
     */
    goesWith: Effect.fn("Bundles.goesWith")(function* (
      { connectionId, place, firstId }: Pick<Bundle, "connectionId" | "place" | "firstId">,
      message: ChatMessage,
      minutes: number,
    ) {
      const taken = yield* sql`
        UPDATE plugin_chat.bundles SET first_id = ${afterOf(message)}, first_at = ${saidAt(message)}, tries = 0,
          due_at = ${yield* now} + make_interval(mins => ${minutes}::int)
        WHERE connection_id = ${connectionId} AND place = ${place} AND first_id = ${firstId}
        RETURNING place
      `;
      return taken.length > 0;
    }),
    due: Effect.flatMap(now, (time) =>
      fitting(sql`
        SELECT ${bundle} FROM plugin_chat.bundles
        WHERE due_at <= ${time} ORDER BY due_at
      `),
    ),
    /** Answers whether it was this server that ended it, and nobody else has. */
    end: (id: ConnectionId, { place, firstId }: Pick<Bundle, "place" | "firstId">) =>
      Effect.map(
        sql`
          DELETE FROM plugin_chat.bundles WHERE connection_id = ${id} AND place = ${place} AND first_id = ${firstId}
          RETURNING place
        `,
        (ended) => ended.length > 0,
      ),
    later: Effect.fn("Bundles.later")(function* (id: ConnectionId, place: string) {
      yield* sql`
        UPDATE plugin_chat.bundles SET tries = tries + 1, due_at = ${yield* now} + interval '1 minute'
        WHERE connection_id = ${id} AND place = ${place}
      `;
    }),
    nextAt: Effect.flatMap(now, (time) =>
      Effect.map(
        sql`SELECT ${millisOf(sql, "due_at")} AS at FROM plugin_chat.bundles WHERE due_at > ${time} ORDER BY due_at LIMIT 1`.pipe(
          asTimes,
        ),
        ([next]) => next?.at,
      ),
    ),
  };
});
