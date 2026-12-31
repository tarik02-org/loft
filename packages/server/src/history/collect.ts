import { now } from "@loft/database/time";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { makeLines } from "./lines.ts";

/**
 * Deletes what no thread shows. A branch whose thread is gone is still there for those that descend from it, up to
 * where the last of them left it.
 */
export const collect = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const { isShown } = makeLines(sql);
  // A branch that is shown, by which thread's branches, and how far.
  yield* sql`
    CREATE TEMPORARY TABLE shown_branches ON COMMIT DROP AS
    WITH RECURSIVE shown AS (
      SELECT id, parent_id, forked_at, NULL::bigint AS upper FROM branches WHERE thread_id IS NOT NULL
      UNION
      SELECT b.id, b.parent_id, b.forked_at, least(s.forked_at, s.upper) FROM shown s JOIN branches b ON b.id = s.parent_id
    )
    SELECT id, CASE WHEN bool_or(upper IS NULL) THEN NULL ELSE max(upper) END AS upper FROM shown GROUP BY id
  `;
  // What a projection reads now it has to have remembered, or it would not hear that it is gone.
  yield* sql`SELECT 1 FROM projections ORDER BY plugin, name FOR UPDATE`;
  yield* sql`
    WITH gone AS (
      DELETE FROM items i USING branches b LEFT JOIN shown_branches s ON s.id = b.id
      WHERE i.branch_id = b.id AND b.thread_id IS NULL AND (s.id IS NULL OR NOT ${isShown(sql`i.position`, sql`s`)})
      RETURNING i.branch_id, i.position, i.kind
    )
    INSERT INTO projection_gone (plugin, name, branch_id, position)
    SELECT p.plugin, p.name, g.branch_id, g.position
    FROM gone g JOIN projection_cursors c ON c.branch_id = g.branch_id AND g.position <= c.position
    JOIN projections p ON p.plugin = c.plugin AND p.name = c.name AND g.kind = ANY(p.kinds)
    ON CONFLICT DO NOTHING
  `;
  yield* sql`
    DELETE FROM turns t USING branches b LEFT JOIN shown_branches s ON s.id = b.id
    WHERE t.branch_id = b.id AND b.thread_id IS NULL AND (s.id IS NULL OR NOT ${isShown(sql`t.first_position`, sql`s`)})
  `;
  // In one statement, as they refer to each other. A thread may have begun since it was noted what is shown, and its
  // branch is not in there.
  yield* sql`
    DELETE FROM branches b WHERE b.thread_id IS NULL AND NOT EXISTS (SELECT 1 FROM shown_branches s WHERE s.id = b.id)
  `;
  // A write renews the time, so one that is written again just now stays: the row is looked at again once it is free.
  yield* sql`
    DELETE FROM contents c
    WHERE c.written_at < ${yield* now} - interval '1 hour' AND NOT EXISTS (SELECT 1 FROM item_parts p WHERE p.hash = c.hash)
      AND NOT EXISTS (SELECT 1 FROM session_parts p WHERE p.hash = c.hash)
      AND NOT EXISTS (SELECT 1 FROM prepared p WHERE p.hash = c.hash)
  `;
});
