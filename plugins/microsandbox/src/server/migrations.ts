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

export const migrations = {
  "0001_Tables": Tables,
  "0002_Limits": Limits,
  "0003_Together": Together,
  "0004_Room": Room,
};

export const topics = { servers: { programs: ["key", "seen_at"] }, statuses: {} } satisfies Record<
  keyof typeof TOPICS,
  Topics[string]
>;
