import type { Topics } from "@loft/plugin/server/Tables";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import type { TOPICS } from "../topics.ts";

/**
 * - `clusters`: settings and permissions speak of one, and of all in it, by its `name`. `way` is what it is reached
 *   through, by the plugin that has that: `ssh/<the ID of the host>`. Nothing refers to the table of another plugin.
 * - `cluster_zones`: the zones that are named, which with `all_zones` are the excepted ones.
 */
const Clusters = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE plugin_kubernetes.clusters (
      id uuid PRIMARY KEY,
      name text NOT NULL,
      address text NOT NULL,
      ca text,
      server_name text,
      way text,
      credential text NOT NULL,
      about text NOT NULL,
      created_at timestamptz NOT NULL,
      all_zones boolean NOT NULL DEFAULT false
    )
  `;
  yield* sql`CREATE UNIQUE INDEX clusters_name ON plugin_kubernetes.clusters (lower(name))`;
  yield* sql`
    CREATE TABLE plugin_kubernetes.cluster_zones (
      cluster_id uuid REFERENCES plugin_kubernetes.clusters ON DELETE CASCADE,
      zone_id uuid REFERENCES zones ON DELETE CASCADE,
      PRIMARY KEY (cluster_id, zone_id)
    )
  `;
});

/**
 * What threads wait for there. `told` is what one was told last, and `told_count` how many times it was told something,
 * by which each is told once. `kind` and `api_group` name the kind, in whichever version the cluster has it.
 */
const Watches = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE plugin_kubernetes.watches (
      id uuid PRIMARY KEY,
      thread_id uuid NOT NULL REFERENCES threads ON DELETE CASCADE,
      cluster_id uuid NOT NULL REFERENCES plugin_kubernetes.clusters ON DELETE CASCADE,
      api_group text NOT NULL,
      kind text NOT NULL,
      namespace text,
      name text NOT NULL,
      watch_for text NOT NULL CHECK (watch_for IN ('settled', 'ready', 'failed')),
      note text NOT NULL,
      told text CHECK (told IN ('ready', 'failed')),
      told_count integer NOT NULL DEFAULT 0,
      problem text,
      created_at timestamptz NOT NULL,
      UNIQUE NULLS NOT DISTINCT (thread_id, cluster_id, api_group, kind, namespace, name)
    )
  `;
});

export const migrations = { "0001_Clusters": Clusters, "0002_Watches": Watches };

export const topics = {
  clusters: { clusters: [], cluster_zones: [] },
  watches: { watches: ["told", "told_count", "problem"] },
} satisfies Record<keyof typeof TOPICS, Topics[string]>;
