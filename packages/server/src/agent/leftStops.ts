import { query } from "@loft/database/statements";
import { now } from "@loft/database/time";
import type * as Thread from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** Of those in `thread_orders`, one that no server does as an order: it waits for the next session of its thread. */
const STOPPED = "Stopped";
/** Whether a row there is an order to be done now. */
export const isOrder = Effect.map(SqlClient.SqlClient, (sql) => sql`what->>'_tag' <> ${STOPPED}`);

/**
 * A stop where no session is open that could be told: between two tries to open one, or as the server stops. It is
 * written down for whoever opens the next one, or the agent would go on there.
 */
export const makeLeftStops = Effect.map(SqlClient.SqlClient, (sql) => ({
  leave: (id: Thread.ThreadId) =>
    Effect.flatMap(now, (time) =>
      Effect.asVoid(
        query(sql`
          INSERT INTO thread_orders (thread_id, what, created_at)
          VALUES (${id}, jsonb_build_object('_tag', ${STOPPED}::text), ${time})
        `),
      ),
    ),
  /** Answers whether there was one. */
  take: (id: Thread.ThreadId) =>
    Effect.map(
      query(sql`DELETE FROM thread_orders WHERE thread_id = ${id} AND what->>'_tag' = ${STOPPED} RETURNING id`),
      (taken) => taken.length > 0,
    ),
}));
