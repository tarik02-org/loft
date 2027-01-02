import { rows } from "@loft/database/Store";
import { databaseNow } from "@loft/database/time";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import type { ConnectionId } from "../../contract/Chat.ts";

const StoredGroup = Schema.Struct({
  place: Schema.String,
  name: Schema.String,
  /** The message by which the person was asked, for as long as it can be answered. */
  messageId: Schema.NullOr(Schema.String),
});
const asGroups = rows(StoredGroup);

/** After how long somebody else asks what a server has begun to. */
const ASKS_SECONDS = 60;

/** The groups that bots are in, as far as others can bring them there. */
export const makeGroups = Effect.fn("makeGroups")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const at = (id: ConnectionId, place: string) => sql`connection_id = ${id} AND place = ${place}`;
  return {
    of: (id: ConnectionId) =>
      sql`
        SELECT place, name, message_id AS "messageId" FROM plugin_chat.groups WHERE connection_id = ${id}
        ORDER BY name, place
      `.pipe(asGroups),
    isThere: Effect.fn("Groups.isThere")(function* (id: ConnectionId, place: string, name: string) {
      yield* sql`
        INSERT INTO plugin_chat.groups AS g (connection_id, place, name) VALUES (${id}, ${place}, ${name})
        ON CONFLICT (connection_id, place) DO UPDATE SET name = excluded.name WHERE g.name <> excluded.name
      `;
    }),
    isGone: Effect.fn("Groups.isGone")(function* (id: ConnectionId, place: string) {
      yield* sql`DELETE FROM plugin_chat.groups WHERE ${at(id, place)}`;
    }),
    /** Answers whether it is this server's to ask. */
    takeAsking: (id: ConnectionId, place: string) =>
      Effect.map(
        sql`
          UPDATE plugin_chat.groups SET asked_at = ${databaseNow}
          WHERE ${at(id, place)} AND message_id IS NULL
            AND (asked_at IS NULL OR asked_at < ${databaseNow} - make_interval(secs => ${ASKS_SECONDS}::int))
          RETURNING place
        `,
        (taken) => taken.length > 0,
      ),
    asked: Effect.fn("Groups.asked")(function* (id: ConnectionId, place: string, messageId: string) {
      yield* sql`UPDATE plugin_chat.groups SET message_id = ${messageId} WHERE ${at(id, place)}`;
    }),
    /** Answers whether it was this server that ended it. */
    endAsking: (id: ConnectionId, place: string) =>
      Effect.map(
        sql`
          UPDATE plugin_chat.groups SET message_id = NULL WHERE ${at(id, place)} AND message_id IS NOT NULL
          RETURNING place
        `,
        (ended) => ended.length > 0,
      ),
  };
});
