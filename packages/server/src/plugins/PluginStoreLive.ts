import { makeFitting, rows } from "@loft/database/Store";
import { now } from "@loft/database/time";
import { PluginId } from "@loft/domain/Plugin";
import { PluginManifest, PluginSource } from "@loft/domain/PluginBuild";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { Followed, FoundBuild, FoundFile, KnownBuild, PluginBuild, PluginStore } from "./PluginStore.ts";

/** How often newer versions are looked for. */
const LOOKS = "6 hours";
/** What somebody looked at and did not take goes after that. */
const FORGOTTEN = "1 day";

const asFiles = rows(Schema.Struct({ file: Schema.Uint8Array }));
const asKnown = rows(KnownBuild);
const asFound = rows(FoundBuild);
const asFoundFiles = rows(FoundFile);
const asFollowed = rows(Followed);
const asVersions = rows(Schema.Struct({ version: Schema.String }));
const asIds = rows(Schema.Struct({ id: PluginId }));
const asPublishers = rows(Schema.Struct({ key: Schema.String, name: Schema.String }));
const asTurned = rows(Schema.Struct({ id: Schema.String, isOn: Schema.Boolean }));
const encodeSource = Schema.encodeSync(Schema.fromJsonString(PluginSource));
const encodeManifest = Schema.encodeSync(Schema.fromJsonString(PluginManifest));

export const makePluginStore = Effect.fn("makePluginStore")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const asBuilds = (yield* makeFitting)("plugin_builds", PluginBuild, "hash");
  const followed = sql`plugin_id AS id, source, updates_itself AS "updatesItself", is_kept AS "isKept"`;

  return PluginStore.of({
    builds: asBuilds(
      sql`
        SELECT hash, manifest, problem, signed_by AS "signedBy" FROM plugin_builds ORDER BY plugin_id, added_at DESC
      `,
    ),
    buildsOf: (id) =>
      sql`
        SELECT hash, manifest->>'version' AS version, (manifest->>'contract')::int AS contract, file,
          signed_by AS "signedBy"
        FROM plugin_builds WHERE plugin_id = ${id} ORDER BY added_at DESC
      `.pipe(asKnown),
    fileOf: (hash) =>
      Effect.map(asFiles(sql`SELECT file FROM plugin_builds WHERE hash = ${hash}`), ([row]) => row?.file),
    putBuild: Effect.fn("PluginStore.putBuild")(function* (hash, manifest, file, signedBy) {
      const { id } = manifest;
      yield* sql`
        INSERT INTO plugin_builds (hash, plugin_id, manifest, file, signed_by, added_at)
        VALUES (${hash}, ${id}, ${encodeManifest(manifest)}::text::jsonb, ${file}, ${signedBy}, ${yield* now})
        ON CONFLICT (hash) DO UPDATE SET problem = NULL, signed_by = excluded.signed_by, added_at = excluded.added_at
      `;
      yield* sql`
        DELETE FROM plugin_builds WHERE plugin_id = ${id} AND hash <> ${hash} AND hash IS DISTINCT FROM (
          SELECT hash FROM plugin_builds WHERE plugin_id = ${id} AND hash <> ${hash} AND problem IS NULL
          ORDER BY added_at DESC LIMIT 1
        )
      `;
    }, sql.withTransaction),
    againBuild: (hash) =>
      Effect.flatMap(now, (time) =>
        sql`
          UPDATE plugin_builds SET problem = NULL, added_at = ${time} WHERE hash = ${hash}
          RETURNING plugin_id AS id
        `.pipe(
          asIds,
          Effect.map(([row]) => row?.id),
        ),
      ),
    noteProblem: (hash, detail) =>
      Effect.asVoid(sql`UPDATE plugin_builds SET problem = ${detail} WHERE hash = ${hash}`),
    removeBuilds: (id) =>
      Effect.map(sql`DELETE FROM plugin_builds WHERE plugin_id = ${id} RETURNING hash`, (gone) => gone.length > 0),

    found: asFound(sql`
      SELECT hash, manifest, source, changes, page, signed_by AS "signedBy" FROM found_plugins ORDER BY found_at
    `),
    foundFile: (hash) =>
      Effect.map(
        asFoundFiles(
          sql`SELECT file, manifest, source, signed_by AS "signedBy" FROM found_plugins WHERE hash = ${hash}`,
        ),
        ([row]) => row,
      ),
    keepFound: ({ hash, manifest, source, changes, page, signedBy }, file) =>
      Effect.flatMap(now, (time) =>
        Effect.asVoid(sql`
          INSERT INTO found_plugins (hash, plugin_id, manifest, file, source, changes, page, signed_by, found_at)
          VALUES (${hash}, ${manifest.id}, ${encodeManifest(manifest)}::text::jsonb, ${file},
            ${encodeSource(source)}::text::jsonb, ${changes}, ${page}, ${signedBy}, ${time})
          ON CONFLICT (hash) DO UPDATE SET manifest = excluded.manifest, source = excluded.source,
            changes = excluded.changes, page = excluded.page, signed_by = excluded.signed_by, found_at = excluded.found_at
        `),
      ),
    forgetFound: (hash) => Effect.asVoid(sql`DELETE FROM found_plugins WHERE hash = ${hash}`),
    forgetFoundOf: (id, but) =>
      Effect.asVoid(
        sql`DELETE FROM found_plugins WHERE plugin_id = ${id} AND hash IS DISTINCT FROM ${but ?? null}::text`,
      ),
    forgetOld: Effect.flatMap(now, (time) =>
      Effect.asVoid(sql`
        DELETE FROM found_plugins o WHERE found_at < ${time} - ${FORGOTTEN}::interval
          AND NOT EXISTS (SELECT 1 FROM plugin_sources s WHERE s.plugin_id = o.plugin_id)
      `),
    ),
    versionsOf: (id) =>
      sql`
        SELECT manifest->>'version' AS version FROM plugin_builds WHERE plugin_id = ${id}
        UNION ALL SELECT manifest->>'version' FROM found_plugins WHERE plugin_id = ${id}
      `.pipe(
        asVersions,
        Effect.map((all) => all.map(({ version }) => version)),
      ),

    followed: asFollowed(sql`SELECT ${followed} FROM plugin_sources`),
    follow: (id, source) =>
      Effect.flatMap(now, (time) =>
        Effect.asVoid(sql`
          INSERT INTO plugin_sources (plugin_id, source, looked_at) VALUES (${id}, ${encodeSource(source)}::text::jsonb, ${time})
          ON CONFLICT (plugin_id) DO UPDATE SET source = excluded.source, looked_at = excluded.looked_at
        `),
      ),
    updateItself: (id, isOn) =>
      Effect.map(
        sql`UPDATE plugin_sources SET updates_itself = ${isOn} WHERE plugin_id = ${id} RETURNING plugin_id`,
        (changed) => changed.length > 0,
      ),
    keep: (id, isKept) =>
      Effect.map(
        sql`UPDATE plugin_sources SET is_kept = ${isKept} WHERE plugin_id = ${id} RETURNING plugin_id`,
        (changed) => changed.length > 0,
      ),
    unfollow: (id) => Effect.asVoid(sql`DELETE FROM plugin_sources WHERE plugin_id = ${id}`),
    due: (contract) =>
      Effect.flatMap(now, (time) =>
        sql`
          UPDATE plugin_sources s SET looked_at = ${time}
          WHERE source->>'_tag' <> 'File' AND (looked_at < ${time} - ${LOOKS}::interval OR NOT EXISTS (
            SELECT 1 FROM plugin_builds b
            WHERE b.plugin_id = s.plugin_id AND b.manifest->>'contract' = ${`${contract}`}
          ))
          RETURNING ${followed}
        `.pipe(asFollowed),
      ),

    publishers: Effect.map(
      asPublishers(sql`SELECT key, name FROM plugin_publishers`),
      (all) => new Map(all.map(({ key, name }) => [key, name])),
    ),
    trust: (key, name) =>
      Effect.asVoid(sql`
        INSERT INTO plugin_publishers (key, name) VALUES (${key}, ${name})
        ON CONFLICT (key) DO UPDATE SET name = excluded.name
      `),
    distrust: (key) => Effect.asVoid(sql`DELETE FROM plugin_publishers WHERE key = ${key}`),
    forgetPublishers: Effect.asVoid(sql`
      DELETE FROM plugin_publishers p WHERE NOT EXISTS (SELECT 1 FROM plugin_builds b WHERE b.signed_by = p.key)
    `),

    turned: Effect.map(
      asTurned(sql`SELECT id, is_on AS "isOn" FROM plugins_turned`),
      (all) => new Map(all.map(({ id, isOn }) => [id, isOn])),
    ),
    turn: (id, isOn) =>
      Effect.asVoid(sql`
        INSERT INTO plugins_turned (id, is_on) VALUES (${id}, ${isOn})
        ON CONFLICT (id) DO UPDATE SET is_on = excluded.is_on
      `),
    forgetTurned: (id) => Effect.asVoid(sql`DELETE FROM plugins_turned WHERE id = ${id}`),
  });
});

export const PluginStoreLive = Layer.effect(PluginStore, makePluginStore());
