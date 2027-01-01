import { orNotFound, uuid } from "@loft/database/Store";
import type { Holding } from "@loft/domain/Policy";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";

/** Where a policy or a preset holds. A row with neither a zone nor a project means everywhere. */
export const holdingPlaces = (sql: SqlClient.SqlClient, table: string, owner: string) => {
  const holds = sql`(
    SELECT coalesce(jsonb_agg(CASE
      WHEN p.zone_id IS NOT NULL THEN jsonb_build_object('_tag', 'Zone', 'zoneId', p.zone_id)
      WHEN p.project_id IS NOT NULL THEN jsonb_build_object('_tag', 'Project', 'projectId', p.project_id)
      ELSE jsonb_build_object('_tag', 'Everywhere')
    END ORDER BY p.zone_id NULLS FIRST, p.project_id), '[]') FROM ${sql(table)} p WHERE p.${sql(owner)} = o.id
  )`;

  const set = Effect.fnUntraced(function* (id: string, input: { readonly holds: ReadonlyArray<Holding> }) {
    yield* sql`DELETE FROM ${sql(table)} WHERE ${sql(owner)} = ${id}`;
    for (const place of input.holds) {
      if (place._tag === "Zone") {
        yield* sql`SELECT 1 FROM zones WHERE id = ${uuid(place.zoneId)} FOR KEY SHARE`.pipe(
          orNotFound("Zone", place.zoneId),
        );
      } else if (place._tag === "Project") {
        yield* sql`SELECT 1 FROM projects WHERE id = ${uuid(place.projectId)} FOR KEY SHARE`.pipe(
          orNotFound("Project", place.projectId),
        );
      }
      yield* sql`
        INSERT INTO ${sql(table)} (${sql(owner)}, zone_id, project_id) VALUES (
          ${id}, ${place._tag === "Zone" ? place.zoneId : null}::uuid,
          ${place._tag === "Project" ? place.projectId : null}::uuid
        ) ON CONFLICT DO NOTHING
      `;
    }
  });

  return { holds, set };
};
