import { makeFitting, rows, uuid } from "@loft/database/Store";
import type { ThreadId } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import { makeLines } from "../history/lines.ts";
import { reportKey } from "../history/ThreadInbox.ts";
import { isAgentTask } from "../history/ThreadInboxLive.ts";
import { GivenTask, MissedOutcome, MissedReport, MissedStore } from "./MissedStore.ts";

const asTasks = rows(GivenTask);
const asReports = rows(MissedReport);

export const makeMissedStore = Effect.fn("makeMissedStore")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const { lineOf, visible } = makeLines(sql);
  const shownItems = visible(sql`items`, sql`o.position`);
  const fitting = (yield* makeFitting())("left_calls", MissedOutcome, "callId");

  // The first task came with the call that started the subagent, and has no key.
  const tasks = sql`
    SELECT c.id::text AS child, c.state, m.id::text AS task, coalesce(m.key, c.parent_call_id) AS "callId", m.seq
    FROM threads c JOIN thread_inbox m ON m.thread_id = c.id
    WHERE ${isAgentTask(sql, sql`m.message`)}
  `;

  const working = Effect.fn("MissedStore.working")((id: ThreadId) =>
    sql`
      SELECT DISTINCT ON (t.child) t.child, t.task, t."callId" FROM (${tasks} AND c.parent_id = ${uuid(id)}) t
      WHERE t.state = 'running' ORDER BY t.child, t.seq DESC
    `.pipe(asTasks),
  );

  const reports = Effect.fn("MissedStore.reports")((id: ThreadId) =>
    sql`
      WITH RECURSIVE ${lineOf({ threadId: id })}, told AS (
        SELECT t.*, r.id::text AS report, r.seq AS told, r.message IS NOT NULL AND r.position IS NOT NULL AS was_taken,
          r.delivered_at IS NULL OR EXISTS (
            SELECT 1 FROM ${shownItems} WHERE o.position = r.position
          ) AS is_known
        FROM (${tasks} AND c.parent_id = ${uuid(id)}) t
        JOIN thread_inbox r ON r.thread_id = ${uuid(id)}
          AND (r.key = ${reportKey("")}::text || t.task OR starts_with(r.key, ${reportKey("")}::text || t.task || ':'))
      )
      SELECT DISTINCT ON (o.task) o.task, o."callId", o.report FROM told o
      WHERE o.was_taken AND NOT EXISTS (SELECT 1 FROM told k WHERE k.task = o.task AND k.is_known)
      ORDER BY o.task, o.told
    `.pipe(asReports),
  );

  const outcomes = Effect.fn("MissedStore.outcomes")((id: ThreadId) =>
    sql`
      WITH RECURSIVE ${lineOf({ threadId: id })}
      SELECT c.call_id AS "callId", c.n, c.tool, c.outcome, c.ended_by AS "endedBy"
      FROM left_calls c
      WHERE c.thread_id IN (SELECT b.thread_id FROM line l JOIN branches b ON b.id = l.branch_id)
        AND (c.outcome IS NOT NULL OR c.thread_id IS DISTINCT FROM ${uuid(id)})
        AND NOT EXISTS (
          SELECT 1 FROM ${shownItems}
          WHERE o.kind = 'Outcome' AND o.head->>'callId' = c.call_id AND o.head->>'state' <> 'silent'
        )
        AND NOT EXISTS (
          SELECT 1 FROM thread_inbox m WHERE m.thread_id = ${uuid(id)} AND m.delivered_at IS NULL
            AND m.message->>'_tag' = 'Outcome' AND m.message->>'callId' = c.call_id
            AND m.message->>'state' <> 'silent'
        )
      ORDER BY c.left_at, c.n
    `.pipe(fitting),
  );

  return MissedStore.of({ working, reports, outcomes });
});

export const MissedStoreLive = Layer.effect(MissedStore, makeMissedStore());
