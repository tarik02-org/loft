import type { Topics } from "@loft/plugin/server/Tables";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import type { TOPICS } from "../topics.ts";

/**
 * - `hosts`: `key` is the one that a person has trusted. Settings and permissions speak of one by its `name`, and of all
 *   of a group by `group_name`. A host that others are reached through is not removed.
 * - `host_zones`: the zones that are named, which with `all_zones` are the excepted ones.
 * - `shells`: of tabs, by the ID that the tab has, and one for the page of a host. `terminal_id` is one of Loft's own
 *   terminals, which are in a table that nothing refers to here.
 */
const Tables = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE plugin_ssh.hosts (
      id uuid PRIMARY KEY,
      name text NOT NULL,
      address text NOT NULL,
      port integer NOT NULL CHECK (port BETWEEN 1 AND 65535),
      user_name text NOT NULL,
      credential text,
      jump_id uuid REFERENCES plugin_ssh.hosts,
      group_name text,
      about text NOT NULL,
      key text,
      created_at timestamptz NOT NULL,
      all_zones boolean NOT NULL DEFAULT false
    )
  `;
  // ssh takes names that differ only in that for one.
  yield* sql`CREATE UNIQUE INDEX hosts_name ON plugin_ssh.hosts (lower(name))`;
  yield* sql`
    CREATE TABLE plugin_ssh.host_zones (
      host_id uuid REFERENCES plugin_ssh.hosts ON DELETE CASCADE,
      zone_id uuid REFERENCES zones ON DELETE CASCADE,
      PRIMARY KEY (host_id, zone_id)
    )
  `;
  yield* sql`
    CREATE TABLE plugin_ssh.shells (
      id uuid PRIMARY KEY,
      host_id uuid NOT NULL REFERENCES plugin_ssh.hosts ON DELETE CASCADE,
      terminal_id uuid NOT NULL,
      is_page boolean NOT NULL
    )
  `;
  yield* sql`CREATE UNIQUE INDEX shells_page ON plugin_ssh.shells (host_id) WHERE is_page`;
});

/**
 * Files on their way to a host. They are in `part` there, beside `path`, and get that name once they are whole: `written`
 * says how far that is without a gap, at whatever server the last piece came.
 */
const Uploads = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE plugin_ssh.uploads (
      id uuid PRIMARY KEY,
      host_id uuid NOT NULL REFERENCES plugin_ssh.hosts ON DELETE CASCADE,
      path text NOT NULL,
      part text NOT NULL,
      size bigint NOT NULL,
      written bigint NOT NULL DEFAULT 0,
      touched_at timestamptz NOT NULL
    )
  `;
});

/**
 * All that a host is reached through, `place` by `place`, the first one first. Before, each had only the one before it, in
 * `hosts.jump_id`, and what that one was reached through counted too: so the whole way is written down for each. The column
 * is still written, for versions from before.
 */
const Jumps = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE plugin_ssh.jumps (
      host_id uuid REFERENCES plugin_ssh.hosts ON DELETE CASCADE,
      place integer,
      jump_id uuid NOT NULL REFERENCES plugin_ssh.hosts ON DELETE CASCADE,
      PRIMARY KEY (host_id, place),
      UNIQUE (host_id, jump_id)
    )
  `;
  yield* sql`
    WITH RECURSIVE ways AS (
      SELECT id AS host_id, jump_id, 1 AS back FROM plugin_ssh.hosts WHERE jump_id IS NOT NULL
      UNION ALL
      SELECT w.host_id, h.jump_id, w.back + 1 FROM ways w JOIN plugin_ssh.hosts h ON h.id = w.jump_id
      WHERE h.jump_id IS NOT NULL
    )
    INSERT INTO plugin_ssh.jumps (host_id, place, jump_id)
    SELECT host_id, (row_number() OVER (PARTITION BY host_id ORDER BY back DESC) - 1)::int, jump_id FROM ways
  `;
});

// Old versions still clear hosts.jump_id on deletion. Keep the column until a version that leaves it alone ships.
const DropJumpForeignKey = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE plugin_ssh.hosts DROP CONSTRAINT hosts_jump_id_fkey`;
});

export const migrations = {
  "0001_Tables": Tables,
  "0002_Uploads": Uploads,
  "0003_Jumps": Jumps,
  "0004_DropJumpForeignKey": DropJumpForeignKey,
};

export const topics = {
  hosts: { hosts: [], host_zones: [], jumps: [] },
  shells: { shells: [] },
} satisfies Record<keyof typeof TOPICS, Topics[string]>;
