import { makeFitting, rows, uuid } from "@loft/database/Store";
import { databaseNow, now } from "@loft/database/time";
import { Cursor, ThreadId } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { ConnectionId } from "../../contract/Chat.ts";
import { Begun } from "../telling.ts";
import { asIds } from "./columns.ts";
import { TOLD_DAYS } from "./replies.ts";

/** A thread that is told to places. */
const Talk = Schema.Struct({ cursor: Schema.NullOr(Cursor), turn: Schema.NullOr(Begun) });
const Untold = Schema.Struct({ threadId: ThreadId, connections: Schema.Array(ConnectionId) });

const asTalks = rows(Talk);
const encodeBegun = Schema.encodeEffect(Schema.fromJsonString(Schema.NullOr(Begun)));
const encodeCursor = Schema.encodeEffect(Schema.fromJsonString(Schema.NullOr(Cursor)));

/** For how long a server tells an answer without saying that it still does. */
const TELLS_SECONDS = 30;

/** Which threads are told to places, up to where, and which server is at it. */
export const makeTalks = Effect.fn("makeTalks")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const fitting = (yield* makeFitting())("talks", Untold, "threadId");

  return {
    /** A thread that goes on in places. What it said before is not told there. */
    add: Effect.fn("Talks.add")(function* (id: ThreadId, cursor: Cursor | null) {
      const json = yield* Effect.orDie(encodeCursor(cursor));
      yield* sql`
        INSERT INTO plugin_chat.talks (thread_id, cursor) VALUES (${id}, ${json}::text::jsonb) ON CONFLICT DO NOTHING
      `;
    }),
    get: (id: ThreadId) =>
      Effect.map(
        sql`SELECT cursor, turn FROM plugin_chat.talks WHERE thread_id = ${uuid(id)}`.pipe(asTalks),
        ([found]) => found,
      ),
    /** Those that nobody tells of, though something is to be told; with `all` also those where nobody knows whether it is. */
    untold: (all: boolean) =>
      Effect.flatMap(now, (time) =>
        fitting(sql`
          SELECT k.thread_id::text AS "threadId", (
            SELECT coalesce(jsonb_agg(DISTINCT t.connection_id), '[]') FROM plugin_chat.ties t
            -- What it said to a place that goes to another thread by now may still have to get there.
            WHERE t.thread_id = k.thread_id OR t.id IN (
              SELECT r.tie_id FROM plugin_chat.replies r
              WHERE r.thread_id = k.thread_id AND r.state IN ('writing', 'waiting', 'gone')
            )
          ) AS connections
          FROM plugin_chat.talks k
          WHERE (k.told_until IS NULL OR k.told_until < ${databaseNow}) AND (EXISTS (
            SELECT 1 FROM plugin_chat.ties t WHERE t.thread_id = k.thread_id
              AND (${all} OR t.awaited IS NOT NULL OR t.owes IS NOT NULL OR t.is_writing)
              AND t.last_at > ${time} - make_interval(days => ${TOLD_DAYS}::int)
          ) OR EXISTS (
            SELECT 1 FROM plugin_chat.replies r
            WHERE r.thread_id = k.thread_id AND r.state IN ('writing', 'waiting', 'gone')
              AND r.made_at > ${time} - make_interval(days => ${TOLD_DAYS}::int)
          ))
        `),
      ),
    /** Takes it on to tell what a thread says, or says that one still does. Answers whether nobody else is at it. */
    takeOn: (id: ThreadId, server: string) =>
      Effect.map(
        sql`
          UPDATE plugin_chat.talks SET told_by = ${server}, told_until = ${databaseNow} + make_interval(secs => ${TELLS_SECONDS}::int)
          WHERE thread_id = ${id} AND (told_until IS NULL OR told_until < ${databaseNow} OR told_by = ${server})
          RETURNING thread_id::text AS id
        `.pipe(asIds),
        (taken) => taken.length > 0,
      ),
    leave: Effect.fn("Talks.leave")(function* (id: ThreadId, server: string) {
      yield* sql`UPDATE plugin_chat.talks SET told_until = NULL WHERE thread_id = ${id} AND told_by = ${server}`;
    }),
    /** All up to the cursor is told. */
    told: Effect.fn("Talks.told")(function* (id: ThreadId, cursor: Cursor, turn: Begun) {
      const at = yield* Effect.orDie(encodeCursor(cursor));
      const known = yield* Effect.orDie(encodeBegun(turn));
      yield* sql`
        UPDATE plugin_chat.talks SET cursor = ${at}::text::jsonb, turn = ${known}::text::jsonb WHERE thread_id = ${id}
      `;
    }),
  };
});
