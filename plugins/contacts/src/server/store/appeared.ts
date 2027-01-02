import { millisOf, rows, uuid } from "@loft/database/Store";
import { now } from "@loft/database/time";
import type { ThreadId } from "@loft/domain/Thread";
import { ZoneId } from "@loft/domain/Zone";
import { Threads } from "@loft/plugin/server/Threads";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { CameUp, ContactId } from "../../Contact.ts";
import { roots } from "../statements.ts";

/** How much somebody was spoken of or to in one zone. */
export const UseRow = Schema.Struct({
  contactId: ContactId,
  zoneId: ZoneId,
  /** What was yesterday counts more than what was a month ago. Nothing for who was only seen there. */
  weight: Schema.Finite,
  at: Schema.Finite,
});
export type UseRow = typeof UseRow.Type;

const asUses = rows(UseRow);
const asCameUp = rows(CameUp);

/** Each use weighs half as much after so many days. */
const HALF_DAYS = 14;
const MOST_THREADS = 50;

/** Where people came up in threads, which `projection.ts` writes down. */
export const makeAppearedRows = Effect.fn("makeAppearedRows")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const { isShown, line, zones } = yield* Threads;
  return {
    uses: Effect.flatMap(now, (time) =>
      sql`
        WITH RECURSIVE ${roots(sql)}
        SELECT r.root::text AS "contactId", z.zone_id::text AS "zoneId",
          coalesce(sum(power(0.5, extract(epoch FROM ${time} - a.said_at) / ${HALF_DAYS * 86_400}))
            FILTER (WHERE a.how <> 'seen'), 0)::float8 AS weight,
          ${millisOf(sql, sql`max(a.said_at)`)} AS at
        FROM plugin_contacts.appeared a
        LEFT JOIN plugin_contacts.handles h ON h.id = a.handle_id
        JOIN roots r ON r.id = coalesce(h.contact_id, a.contact_id)
        JOIN ${zones} z ON z.branch_id = a.branch_id
        GROUP BY r.root, z.zone_id
      `.pipe(asUses),
    ),
    /** Where threads show that they came up, with how they did last. What a fork shows is in both. */
    cameUp: (contactId: ContactId) =>
      sql`
        WITH RECURSIVE ${line()}, ${roots(sql)}
        SELECT l.thread_id::text AS "threadId", (array_agg(a.how ORDER BY a.said_at DESC))[1] AS how,
          ${millisOf(sql, sql`max(a.said_at)`)} AS at
        FROM plugin_contacts.appeared a
        LEFT JOIN plugin_contacts.handles h ON h.id = a.handle_id
        JOIN roots r ON r.id = coalesce(h.contact_id, a.contact_id)
        JOIN line l ON l.branch_id = a.branch_id AND ${isShown(sql`a.position`)}
        WHERE r.root = ${uuid(contactId)}
        GROUP BY l.thread_id ORDER BY max(a.said_at) DESC, l.thread_id LIMIT ${MOST_THREADS}
      `.pipe(asCameUp),

    /** Whether somebody in a service has written in a thread. */
    hasWriter: (threadId: ThreadId) =>
      Effect.map(
        sql`
          WITH RECURSIVE ${line([threadId])}
          SELECT 1 FROM plugin_contacts.appeared a
          JOIN line l ON l.branch_id = a.branch_id AND ${isShown(sql`a.position`)} WHERE a.how = 'wrote' LIMIT 1
        `,
        (found) => found.length > 0,
      ),
  };
});
