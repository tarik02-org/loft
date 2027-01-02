import { now } from "@loft/database/time";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import type { ConnectionId } from "../../contract/Chat.ts";
import { asIds } from "./columns.ts";
import { KNOWN_DAYS } from "./messages.ts";

/** Which messages of the bot are what it wanted to say. Any other is left from a server that died. */
export const makeWritten = Effect.fn("makeWritten")(function* () {
  const sql = yield* SqlClient.SqlClient;
  return {
    /** The bot stands by these. */
    add: Effect.fn("Written.add")(function* (id: ConnectionId, place: string, messageIds: ReadonlyArray<string>) {
      yield* sql`
        INSERT INTO plugin_chat.written (connection_id, place, message_id, written_at)
        SELECT ${id}, ${place}, message_id, ${yield* now} FROM unnest(${messageIds}::text[]) AS message_id ON CONFLICT DO NOTHING
      `;
    }),
    /** Of these messages of the bot, those that it stands by. */
    among: (id: ConnectionId, place: string, messageIds: ReadonlyArray<string>) =>
      Effect.map(
        sql`
          SELECT message_id AS id FROM plugin_chat.written
          WHERE connection_id = ${id} AND place = ${place} AND message_id = ANY(${messageIds}::text[])
        `.pipe(asIds),
        (all): ReadonlySet<string> => new Set(all.map((one) => one.id)),
      ),
    /** Of these messages of the bot, those that nobody wrote down: that it does not stand by, and are not known for anything else. */
    unknown: (id: ConnectionId, place: string, messageIds: ReadonlyArray<string>) =>
      Effect.map(
        sql`
          SELECT message_id AS id FROM unnest(${messageIds}::text[]) AS message_id
          WHERE NOT EXISTS (
            SELECT 1 FROM plugin_chat.written w
            WHERE w.connection_id = ${id} AND w.place = ${place} AND w.message_id = message_id.message_id
          ) AND NOT EXISTS (
            SELECT 1 FROM plugin_chat.asks a
            WHERE a.connection_id = ${id} AND a.place = ${place}
              AND (a.message_id = message_id.message_id OR (a.message_id IS NULL AND a.ended_at IS NULL))
          ) AND NOT EXISTS (
            SELECT 1 FROM plugin_chat.replies r JOIN plugin_chat.ties t ON t.id = r.tie_id
            WHERE t.connection_id = ${id} AND r.place = ${place} AND r.posted ? message_id.message_id
          )
        `.pipe(asIds),
        (all) => all.map((one) => one.id),
      ),
    forgetOld: Effect.flatMap(now, (time) =>
      Effect.asVoid(sql`
        DELETE FROM plugin_chat.written WHERE written_at < ${time} - make_interval(days => ${KNOWN_DAYS}::int)
      `),
    ),
  };
});
