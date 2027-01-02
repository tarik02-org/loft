import { rows } from "@loft/database/Store";
import { ThreadId } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import type { ConnectionId } from "../../contract/Chat.ts";

const asOpenings = rows(Schema.Struct({ threadId: ThreadId }));

/** Places below what threads wrote first, and so where an answer to that goes, before there is one. */
export const makeOpenings = Effect.fn("makeOpenings")(function* () {
  const sql = yield* SqlClient.SqlClient;
  return {
    add: Effect.fn("Openings.add")(function* (id: ConnectionId, place: string, threadId: ThreadId) {
      yield* sql`
        INSERT INTO plugin_chat.openings (connection_id, place, thread_id) VALUES (${id}, ${place}, ${threadId})
        ON CONFLICT DO NOTHING
      `;
    }),
    at: (id: ConnectionId, place: string) =>
      Effect.map(
        sql`
          SELECT thread_id::text AS "threadId" FROM plugin_chat.openings WHERE connection_id = ${id} AND place = ${place}
        `.pipe(asOpenings),
        ([found]) => found?.threadId,
      ),
  };
});
