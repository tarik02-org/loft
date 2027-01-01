import { rows, uuid, uuids } from "@loft/database/Store";
import { now } from "@loft/database/time";
import { inserted } from "@loft/database/statements";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { EndedTurn, EndedTurnStore } from "./EndedTurnStore.ts";

const asEnded = rows(EndedTurn);
const asNow = rows(Schema.Struct({ at: Schema.String }));

const make = Effect.map(SqlClient.SqlClient, (sql) => {
  const micros = (column: string) => sql`floor(extract(epoch FROM ${sql(column)}) * 1000000)::bigint`;
  return EndedTurnStore.of({
    now: Effect.flatMap(now, (time) =>
      sql`SELECT ${micros("now")}::text AS at FROM (SELECT ${time} AS now) n`.pipe(
        asNow,
        inserted,
        Effect.map(({ at }) => at),
      ),
    ),
    after: ({ projectIds, threadId, onlyFailed }, { at, key }, most, lag) =>
      Effect.flatMap(now, (time) =>
        asEnded(sql`
          WITH page AS (
            SELECT e.at, e.key, e.thread_id, e.branch_id, e.first_position, e.has_failed FROM (
              SELECT ${micros("u.ended_at")} AS at, u.branch_id || '/' || u.ordinal AS key, b.thread_id, u.branch_id,
                u.first_position, u.state = 'failed' AS has_failed
              FROM turns u JOIN branches b ON b.id = u.branch_id JOIN threads t ON t.id = b.thread_id
              WHERE t.project_id = ANY(${uuids(projectIds)}::text[]::uuid[])
                AND ${threadId === undefined ? sql`t.parent_id IS NULL` : sql`t.id = ${uuid(threadId)}`}
                AND u.ended_at IS NOT NULL
                AND u.ended_at >= to_timestamp(${at}::bigint / 1000000)
                AND u.ended_at < ${time} - make_interval(secs => ${lag / 1000}::float8)
                AND ${onlyFailed ? sql`u.state = 'failed'` : sql`true`}
            ) e
            WHERE (e.at, e.key) > (${at}::bigint, ${key}::text)
            ORDER BY e.at, e.key LIMIT ${most}
          )
          SELECT p.at::text, p.key, p.thread_id::text AS "threadId", p.branch_id::text AS "branchId",
            p.first_position::float8 AS first,
            (
              SELECT min(n.first_position) FROM turns n
              WHERE n.branch_id = p.branch_id AND n.first_position > p.first_position
            )::float8 AS next,
            p.has_failed AS "hasFailed"
          FROM page p
          ORDER BY p.at, p.key
        `),
      ),
  });
});

export const EndedTurnStoreLive = Layer.effect(EndedTurnStore, make);
