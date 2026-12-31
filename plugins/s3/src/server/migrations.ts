import type { Topics } from "@loft/plugin/server/Tables";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import type { TOPICS } from "../topics.ts";

/**
 * - `connections`: settings and permissions speak of all buckets of one by its `name`. With `has_all`, agents reach all
 *   that its key lists but for `except`.
 * - `connection_zones`: the zones that are named, which with `all_zones` are the excepted ones.
 * - `buckets`: those that a person opened by themselves, each by a `name` that no connection has either.
 */
const Connections = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE plugin_s3.connections (
      id uuid PRIMARY KEY,
      name text NOT NULL,
      endpoint text NOT NULL,
      region text NOT NULL,
      credential text NOT NULL,
      has_all boolean NOT NULL,
      except_buckets text[] NOT NULL,
      created_at timestamptz NOT NULL,
      all_zones boolean NOT NULL DEFAULT false
    )
  `;
  yield* sql`CREATE UNIQUE INDEX connections_name ON plugin_s3.connections (lower(name))`;
  yield* sql`
    CREATE TABLE plugin_s3.connection_zones (
      connection_id uuid REFERENCES plugin_s3.connections ON DELETE CASCADE,
      zone_id uuid REFERENCES zones ON DELETE CASCADE,
      PRIMARY KEY (connection_id, zone_id)
    )
  `;
  yield* sql`
    CREATE TABLE plugin_s3.buckets (
      id uuid PRIMARY KEY,
      connection_id uuid NOT NULL REFERENCES plugin_s3.connections ON DELETE CASCADE,
      name text NOT NULL,
      bucket text NOT NULL,
      prefix text NOT NULL,
      credential text,
      about text NOT NULL,
      created_at timestamptz NOT NULL
    )
  `;
  yield* sql`CREATE UNIQUE INDEX buckets_name ON plugin_s3.buckets (lower(name))`;
  yield* sql`CREATE INDEX buckets_connection ON plugin_s3.buckets (connection_id)`;
});

export const migrations = { "0001_Connections": Connections };

export const topics = {
  connections: { connections: [], connection_zones: [], buckets: [] },
} satisfies Record<keyof typeof TOPICS, Topics[string]>;
