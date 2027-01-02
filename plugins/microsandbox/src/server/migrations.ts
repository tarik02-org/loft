import type { Topics } from "@loft/plugin/server/Tables";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import type { TOPICS } from "../topics.ts";

/**
 * `programs`: servers whose program calls. It is known by its key, in Base64.
 */
const Tables = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE plugin_microsandbox.programs (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      key text NOT NULL UNIQUE,
      name text NOT NULL,
      version text NOT NULL,
      problem text,
      created_at timestamptz NOT NULL,
      seen_at timestamptz NOT NULL
    )
  `;
});

/** The most that a person lets one sandbox of a server have; all that the server has without it. */
const Limits = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    ALTER TABLE plugin_microsandbox.programs
      ADD COLUMN most_cpus integer, ADD COLUMN most_memory_mb integer, ADD COLUMN most_disk_gb integer
  `;
});

/** The same for all sandboxes of a server together; what its program goes by itself without it. */
const Together = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    ALTER TABLE plugin_microsandbox.programs
      ADD COLUMN together_cpus integer, ADD COLUMN together_memory_mb integer, ADD COLUMN together_disk_gb integer
  `;
});

/** How much of the disk of a server stays free of sandboxes; without a number, that goes by its size. */
const Room = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    ALTER TABLE plugin_microsandbox.programs ADD COLUMN keeps_room boolean NOT NULL DEFAULT true,
      ADD COLUMN room_below_gb integer, ADD COLUMN room_until_gb integer
  `;
});

/** How many sandboxes of a server may be awake, and how much memory it has, as it said last. */
const Awake = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    ALTER TABLE plugin_microsandbox.programs ADD COLUMN together_awake integer, ADD COLUMN memory_mb integer
  `;
});

/**
 * One number counted the sandboxes of all servers, and a zone or project with a larger one went past it. So the largest
 * of them is what could really be awake. Zones and projects keep theirs as a share. Where nobody had said one for
 * everywhere, memory decides from now on.
 */
const AwakeBefore = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    WITH said (is_everywhere, at_once) AS (
      SELECT true, (settings->'machines'->>'atOnce')::integer FROM global_settings
      UNION ALL
      SELECT p.zone_id IS NULL AND p.project_id IS NULL, (s.settings->'machines'->>'atOnce')::integer
      FROM settings_presets s JOIN settings_preset_places p ON p.preset_id = s.id
      UNION ALL SELECT false, (settings->'machines'->>'atOnce')::integer FROM zones
      UNION ALL SELECT false, (settings->'machines'->>'atOnce')::integer FROM projects
    )
    UPDATE plugin_microsandbox.programs SET together_awake = (SELECT max(at_once) FROM said)
    WHERE EXISTS (SELECT 1 FROM said WHERE is_everywhere AND at_once IS NOT NULL)
  `;
});

export const migrations = {
  "0001_Tables": Tables,
  "0002_Limits": Limits,
  "0003_Together": Together,
  "0004_Room": Room,
  "0005_Awake": Awake,
  "0006_AwakeBefore": AwakeBefore,
};

export const topics = { servers: { programs: ["key", "seen_at"] }, statuses: {} } satisfies Record<
  keyof typeof TOPICS,
  Topics[string]
>;
