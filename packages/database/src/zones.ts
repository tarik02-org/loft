import { namedIn } from "@loft/domain/Zones";
import type { Zones } from "@loft/domain/Zones";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import { orNotFound, uuid } from "./Store.ts";

/**
 * Where it is written in which zones something is: `table` says by `all_zones` whether that is all, and `named` has a row
 * for each zone that is named, which is excepted then. `whose` is there what `id` is in the table.
 */
export interface ZonedTable {
  readonly table: string;
  readonly id: string;
  readonly named: string;
  readonly whose: string;
}

/** The zones of a row of the table, which the query calls `row`. */
export const zonesOf = (sql: SqlClient.SqlClient, { id, named, whose }: ZonedTable, row: string): Statement.Fragment =>
  sql`(
    SELECT CASE WHEN ${sql(`${row}.all_zones`)}
      THEN jsonb_build_object('_tag', 'All', 'except', coalesce(jsonb_agg(z.zone_id ORDER BY z.zone_id), '[]'))
      ELSE jsonb_build_object('_tag', 'Only', 'zoneIds', coalesce(jsonb_agg(z.zone_id ORDER BY z.zone_id), '[]')) END
    FROM ${sql(named)} z WHERE ${sql(`z.${whose}`)} = ${sql(`${row}.${id}`)}
  )`;

/** Whether zones that are written as JSON have one. */
export const hasZone = (sql: SqlClient.SqlClient, zones: Statement.Fragment, zoneId: string): Statement.Fragment =>
  sql`CASE WHEN ${zones}->>'_tag' = 'All' THEN NOT ${zones}->'except' ? ${zoneId} ELSE ${zones}->'zoneIds' ? ${zoneId} END`;

/** Has something be in these zones and no others; one that is not there is said. */
export const setZones = Effect.fnUntraced(function* (
  { table, id, named, whose }: ZonedTable,
  of: string,
  zones: Zones,
) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`UPDATE ${sql(table)} SET all_zones = ${zones._tag === "All"} WHERE ${sql(id)} = ${of}`;
  yield* sql`DELETE FROM ${sql(named)} WHERE ${sql(whose)} = ${of}`;
  // One may be named twice.
  for (const zoneId of new Set(namedIn(zones))) {
    yield* sql`SELECT 1 FROM zones WHERE id = ${uuid(zoneId)} FOR KEY SHARE`.pipe(orNotFound("Zone", zoneId));
    yield* sql`INSERT INTO ${sql(named)} (${sql(whose)}, zone_id) VALUES (${of}, ${zoneId})`;
  }
});
