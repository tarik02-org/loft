import { query } from "@loft/database/statements";
import type { CredentialRef } from "@loft/domain/Credential";
import type { ProjectId } from "@loft/domain/Project";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

/**
 * Has what goes by the name of a credential go by its new one, within the transaction that moves it. Policies and what was
 * said by hand all do, or one that says never of it would say nothing any more. Of settings and servers of threads only
 * those do that still have it: of a project, that and those inside.
 */
export const carryNames = Effect.fnUntraced(function* (
  from: CredentialRef,
  to: CredentialRef,
  projectId: ProjectId | null,
) {
  const sql = yield* SqlClient.SqlClient;
  /** What a line speaks of, with the new name. */
  const renamed = (thing: Statement.Fragment) => sql`
    CASE WHEN ${thing}->>'ref' = ${from} THEN jsonb_set(${thing}, '{ref}', to_jsonb(${to}::text))
      ELSE jsonb_set(${thing}, '{target}', to_jsonb(${to}::text)) END
  `;
  const speaksOf = (thing: Statement.Fragment) => sql`(
    ${thing}->>'_tag' = 'Credential' AND ${thing}->>'ref' = ${from}
    OR ${thing}->>'_tag' = 'Own' AND starts_with(${thing}->>'what', 'credentials.') AND ${thing}->>'target' = ${from}
  )`;
  const [thing, ofLine] = [sql`thing`, sql`(line->'thing')`];
  yield* query(sql`UPDATE said_by_hand SET thing = ${renamed(thing)} WHERE ${speaksOf(thing)}`);
  yield* query(sql`
    UPDATE policies SET lines = (
      SELECT jsonb_agg(
        CASE WHEN ${speaksOf(ofLine)} THEN jsonb_set(line, '{thing}', ${renamed(ofLine)}) ELSE line END ORDER BY n
      )
      FROM jsonb_array_elements(lines) WITH ORDINALITY AS each(line, n)
    ) WHERE EXISTS (SELECT 1 FROM jsonb_array_elements(lines) AS line WHERE ${speaksOf(ofLine)})
  `);
  const having =
    projectId === null
      ? sql`SELECT id FROM projects`
      : sql`
          WITH RECURSIVE down AS (
            SELECT ${projectId}::uuid AS id UNION ALL SELECT p.id FROM projects p JOIN down ON p.parent_id = down.id
          ) SELECT id FROM down
        `;
  yield* query(sql`
    UPDATE projects SET settings = jsonb_set(settings, '{commits,key}', to_jsonb(${to}::text))
    WHERE settings->'commits'->>'key' = ${from} AND id IN (${having})
  `);
  const ofThreads = sql`thread_id IN (SELECT t.id FROM threads t WHERE t.project_id IN (${having}))`;
  yield* query(sql`UPDATE thread_mcp_servers SET credential = ${to} WHERE credential = ${from} AND ${ofThreads}`);
  yield* query(sql`
    UPDATE thread_mcp_servers SET at = jsonb_set(at, '{credentials}', (
      SELECT jsonb_object_agg(key, CASE WHEN value = ${from} THEN ${to} ELSE value END)
      FROM jsonb_each_text(at->'credentials')
    )) WHERE ${ofThreads} AND EXISTS (SELECT 1 FROM jsonb_each_text(at->'credentials') WHERE value = ${from})
  `);
});
