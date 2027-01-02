import { rows } from "@loft/database/Store";
import { EnvironmentId } from "@loft/domain/Environment";
import type { ThreadId } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { TicketStore } from "./TicketStore.ts";
import type { TicketAt } from "./TicketStore.ts";

const asTickets = rows(Schema.Struct({ environmentId: EnvironmentId, path: Schema.String }));

export const makeTicketStore = Effect.fn("makeTicketStore")(function* () {
  const sql = yield* SqlClient.SqlClient;

  const use = Effect.fn("TicketStore.use")(({ environmentId, path }: TicketAt, threadId: ThreadId) =>
    Effect.asVoid(sql`
      INSERT INTO ticket_uses (environment_id, path, thread_id) VALUES (${environmentId}, ${path}, ${threadId})
      ON CONFLICT DO NOTHING
    `),
  );

  const copy = Effect.fn("TicketStore.copy")((from: ThreadId, to: ThreadId) =>
    Effect.asVoid(sql`
      INSERT INTO ticket_uses (environment_id, path, thread_id)
      SELECT environment_id, path, ${to}::uuid FROM ticket_uses WHERE thread_id = ${from}
      ON CONFLICT DO NOTHING
    `),
  );

  const used = asTickets(sql`SELECT DISTINCT environment_id::text AS "environmentId", path FROM ticket_uses`);

  const over = asTickets(sql`
    SELECT uses.environment_id::text AS "environmentId", uses.path
    FROM ticket_uses AS uses LEFT JOIN threads ON threads.id = uses.thread_id
    GROUP BY uses.environment_id, uses.path
    HAVING bool_and(threads.id IS NULL OR threads.closed_at IS NOT NULL)
  `);

  const forget = Effect.fn("TicketStore.forget")(({ environmentId, path }: TicketAt) =>
    Effect.asVoid(sql`DELETE FROM ticket_uses WHERE environment_id = ${environmentId} AND path = ${path}`),
  );

  return TicketStore.of({ use, copy, used, over, forget });
});

export const TicketStoreLive = Layer.effect(TicketStore, makeTicketStore());
