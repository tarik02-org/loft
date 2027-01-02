import { ask, rows, uuid } from "@loft/database/Store";
import { ProjectId } from "@loft/domain/Project";
import { ThreadId } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { reportKey } from "../history/ThreadInbox.ts";
import { isAgentTask } from "../history/ThreadInboxLive.ts";

/** What became of work that an agent has begun. */
export const Fate = Schema.Literals(["goesOn", "settled", "stopped", "deleted"]);
export type Fate = typeof Fate.Type;

const Begun = Schema.Struct({
  threadId: ThreadId,
  title: Schema.String,
  projectId: ProjectId,
  /** What its project is called. */
  project: Schema.String,
  /** Whether the project began with it, and this is what became of all of that, and not of the thread alone. */
  isProject: Schema.Boolean,
  /** All other threads of a project that began with it, but for subagents. */
  beside: Schema.Array(ThreadId),
  /** A stop counts if nobody was told of it: whoever waits for its answer is, and an agent knows what it stopped itself. */
  fate: Fate,
});
export type BegunWork = typeof Begun.Type;
const asBegun = rows(Begun);

export const makeBegunWork = Effect.fn("makeBegunWork")(function* () {
  const sql = yield* SqlClient.SqlClient;
  return Effect.fn("Threads.begunWork")((id: ThreadId) =>
    sql`
      SELECT b.id::text AS "threadId", b.title, p.id::text AS "projectId", p.name AS project,
        b.is_first AND (p.deleted_at IS NOT NULL OR p.settled IS TRUE OR b.closed_at IS NULL) AS "isProject",
        ARRAY(
          SELECT o.id::text FROM threads o
          WHERE b.is_first AND o.project_id = p.id AND o.parent_id IS NULL AND o.id <> b.id ORDER BY o.created_at, o.id
        ) AS beside,
        CASE WHEN p.deleted_at IS NOT NULL THEN 'deleted'
          -- Only a person says so: of what settles by itself nothing is written.
          WHEN b.closed_at IS NOT NULL OR (b.is_first AND p.settled) THEN 'settled'
          WHEN task.id IS NOT NULL AND turn.state = 'stopped' AND NOT EXISTS (
            SELECT 1 FROM thread_inbox r WHERE r.thread_id = b.started_by AND r.key = ${reportKey("")}::text || task.id
          ) THEN 'stopped'
          ELSE 'goesOn' END AS fate
      FROM (
        SELECT t.*, t.project_id <> own.project_id AND NOT EXISTS (
          SELECT 1 FROM threads e WHERE e.project_id = t.project_id AND e.created_at < t.created_at
        ) AS is_first, z.zone_id
        FROM threads t JOIN threads own ON own.id = t.started_by JOIN projects z ON z.id = own.project_id
        WHERE t.started_by = ${uuid(id)}
      ) b
      JOIN projects p ON p.id = b.project_id AND p.zone_id = b.zone_id
      LEFT JOIN LATERAL (
        SELECT m.id::text FROM thread_inbox m
        WHERE m.thread_id = b.id AND ${isAgentTask(sql, sql`m.message`)}
        ORDER BY m.seq DESC LIMIT 1
      ) task ON true
      LEFT JOIN LATERAL (
        SELECT u.state FROM branches l JOIN turns u ON u.branch_id = l.id
        WHERE l.thread_id = b.id AND l.is_current ORDER BY u.ordinal DESC LIMIT 1
      ) turn ON true
      ORDER BY b.created_at, b.id
    `.pipe(asBegun, ask),
  );
});
