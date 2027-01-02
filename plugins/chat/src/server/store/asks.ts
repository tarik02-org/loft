import { makeFitting, rows } from "@loft/database/Store";
import { databaseNow, now } from "@loft/database/time";
import { RequestId } from "@loft/domain/Request";
import type { ThreadId } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { ConnectionId } from "../../contract/Chat.ts";

const StoredAsk = Schema.Struct({
  requestId: RequestId,
  connectionId: ConnectionId,
  place: Schema.String,
  /** None while it is just being posted. */
  messageId: Schema.NullOr(Schema.String),
});
export type StoredAsk = typeof StoredAsk.Type;

const asAsks = rows(StoredAsk);

/** After how long somebody else posts what a server has begun to. */
const POSTS_SECONDS = 60;

/** Where the person was asked for something, and whether that is over. */
export const makeAsks = Effect.fn("makeAsks")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const fitting = (yield* makeFitting())("asks", StoredAsk, "requestId");
  const ask = sql`
    a.request_id AS "requestId", a.connection_id AS "connectionId", a.place, a.message_id AS "messageId"
  `;

  return {
    open: fitting(sql`SELECT ${ask} FROM plugin_chat.asks a WHERE a.ended_at IS NULL ORDER BY a.asked_at`),
    get: (requestId: string, id: ConnectionId) =>
      Effect.map(
        asAsks(
          sql`SELECT ${ask} FROM plugin_chat.asks a WHERE a.request_id = ${requestId} AND a.connection_id = ${id}`,
        ),
        ([found]) => found,
      ),
    /** Answers whether it is this server's to post. */
    take: (one: Omit<StoredAsk, "messageId"> & { readonly threadId: ThreadId }) =>
      Effect.map(
        sql`
          INSERT INTO plugin_chat.asks AS a (request_id, connection_id, thread_id, place, asked_at)
          VALUES (${one.requestId}, ${one.connectionId}, ${one.threadId}, ${one.place}, ${databaseNow})
          ON CONFLICT (request_id) DO UPDATE SET asked_at = excluded.asked_at, connection_id = excluded.connection_id,
            thread_id = excluded.thread_id, place = excluded.place
            WHERE a.message_id IS NULL AND a.ended_at IS NULL AND a.asked_at < ${databaseNow} - make_interval(secs => ${POSTS_SECONDS}::int)
          RETURNING request_id
        `,
        (taken) => taken.length > 0,
      ),
    posted: Effect.fn("Asks.posted")(function* (requestId: RequestId, messageId: string) {
      yield* sql`UPDATE plugin_chat.asks SET message_id = ${messageId} WHERE request_id = ${requestId}`;
    }),
    /** Answers whether it was this server that ended it. */
    end: (requestId: RequestId) =>
      Effect.flatMap(now, (time) =>
        Effect.map(
          sql`UPDATE plugin_chat.asks SET ended_at = ${time} WHERE request_id = ${requestId} AND ended_at IS NULL RETURNING request_id`,
          (ended) => ended.length > 0,
        ),
      ),
  };
});
