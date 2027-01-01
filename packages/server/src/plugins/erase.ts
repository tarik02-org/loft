import { ask, rows } from "@loft/database/Store";
import { inserted, query } from "@loft/database/statements";
import { EngineId } from "@loft/domain/Engine";
import { PluginData } from "@loft/domain/Plugin";
import type { PluginId } from "@loft/domain/Plugin";
import { schemaOf } from "@loft/plugin/server/Tables";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { Drafts } from "../drafts/Drafts.ts";
import { forgetPrepared } from "../engines/preparedHandovers.ts";
import { ItemStore } from "../history/ItemStore.ts";
import { SessionStore } from "../history/SessionStore.ts";
import { Projections } from "../projections/Projections.ts";
import { Views } from "../views/Views.ts";

/** What a plugin's own things begin with, wherever they are kept by name. */
const prefixOf = (id: PluginId) => `${id}/`;

const asData = rows(PluginData);

/** What there is of a plugin in the database. */
export const dataOf = Effect.fn("dataOf")(function* (id: PluginId) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql`
    SELECT tables.tables, tables.size, items.items, items.threads, (
      SELECT count(*)::int FROM views WHERE project_id IS NULL AND starts_with(key, ${prefixOf(id)})
    ) AS choices, (
      SELECT count(DISTINCT thread_id)::int FROM engine_sessions
      WHERE engine = ${id} AND native IS NOT NULL AND NOT is_lost AND thread_id IS NOT NULL
    ) AS agents, ARRAY(
      SELECT e.name FROM machines m JOIN environments e ON e.id = m.environment_id
      WHERE m.state <> 'deleted' AND split_part(m.spec->>'provider', ':', 1) = ${id} ORDER BY e.name
    ) AS environments
    FROM (
      SELECT count(*)::int AS tables, coalesce(sum(pg_total_relation_size(c.oid)), 0)::float8 AS size
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE c.relkind = 'r' AND n.nspname = ${schemaOf(id)} AND c.relname <> 'migrations'
    ) tables, (
      SELECT count(*)::int AS items, count(DISTINCT b.thread_id)::int AS threads
      FROM items i JOIN branches b ON b.id = i.branch_id
      WHERE starts_with(i.kind, ${prefixOf(id)}) AND i.head->'data' <> 'null'
    ) items
  `.pipe(asData, inserted, query);
});

/**
 * Deletes it: its own tables here, and all else where that is kept. What somebody signed in to is in the keychain, and
 * is not the plugin's. Within a transaction.
 */
export const erase = Effect.fn("erase")(function* (id: PluginId) {
  const sql = yield* SqlClient.SqlClient;
  yield* query(sql`DELETE FROM turned_off WHERE page = ${id}`);
  yield* query(sql`DELETE FROM applied_upgrades WHERE starts_with(id, ${`plugin:${id}:`})`);
  yield* query(sql`DROP SCHEMA IF EXISTS ${sql(schemaOf(id))} CASCADE`);
  yield* (yield* Projections).forgetPlugin(id);
  yield* forgetPrepared(id);
  yield* ask((yield* SessionStore).forgetEngine(EngineId.make(id)));
  yield* ask((yield* ItemStore).forgetData(id));
  yield* (yield* Views).forgetPlugin(id);
  yield* (yield* Drafts).forgetPlugin(id);
});
