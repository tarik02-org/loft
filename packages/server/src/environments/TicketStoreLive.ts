import { rows } from "@loft/database/Store";
import { EnvironmentId } from "@loft/domain/Environment";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { TicketStore } from "./TicketStore.ts";

const asTickets = rows(Schema.Struct({ environmentId: EnvironmentId, path: Schema.String }));

export const makeTicketStore = Effect.fn("makeTicketStore")(function* () {
  const sql = yield* SqlClient.SqlClient;
  return TicketStore.of({
    use: ({ environmentId, path }, threadId) =>
      Effect.asVoid(sql`
        INSERT INTO ticket_uses (environment_id, path, thread_id) VALUES (${environmentId}, ${path}, ${threadId})
        ON CONFLICT DO NOTHING
      `),
    copy: (from, to) =>
      Effect.asVoid(sql`
        INSERT INTO ticket_uses (environment_id, path, thread_id)
        SELECT environment_id, path, ${to}::uuid FROM ticket_uses WHERE thread_id = ${from}
        ON CONFLICT DO NOTHING
      `),
    used: asTickets(sql`SELECT DISTINCT environment_id::text AS "environmentId", path FROM ticket_uses`),
    over: asTickets(sql`
      SELECT uses.environment_id::text AS "environmentId", uses.path
      FROM ticket_uses AS uses LEFT JOIN threads ON threads.id = uses.thread_id
      GROUP BY uses.environment_id, uses.path
      HAVING bool_and(threads.id IS NULL OR threads.closed_at IS NOT NULL)
    `),
    forget: ({ environmentId, path }) =>
      Effect.asVoid(sql`DELETE FROM ticket_uses WHERE environment_id = ${environmentId} AND path = ${path}`),
  });
});

export const TicketStoreLive = Layer.effect(TicketStore, makeTicketStore());
