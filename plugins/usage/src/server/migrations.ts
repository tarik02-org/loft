import type { Topics } from "@loft/plugin/server/Tables";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import type { TOPICS } from "../topics.ts";

/**
 * - `by_quarter`: what was spent, by project and model. It stays when a thread or a project goes: the money is spent. A
 *   quarter of an hour is the largest piece that has whole days in every time zone.
 * - `counted`: how many tokens of each thread are in there. Those that it has beyond that were used while the plugin was
 *   off.
 * - `limits`: what providers have said last of how much is left. `span` is how long the window is, in milliseconds.
 */
const Tables = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE plugin_usage.by_quarter (
      quarter timestamptz NOT NULL,
      project_id uuid,
      model text NOT NULL,
      input bigint NOT NULL,
      output bigint NOT NULL,
      cache_read bigint NOT NULL,
      cache_write bigint NOT NULL,
      cost double precision,
      unpriced bigint NOT NULL,
      UNIQUE NULLS NOT DISTINCT (quarter, project_id, model)
    )
  `;
  yield* sql`
    CREATE TABLE plugin_usage.counted (
      thread_id uuid PRIMARY KEY REFERENCES threads ON DELETE CASCADE,
      tokens bigint NOT NULL
    )
  `;
  yield* sql`
    CREATE TABLE plugin_usage.limits (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      provider text NOT NULL,
      account text,
      pool text,
      span bigint,
      models jsonb,
      used double precision,
      until timestamptz,
      is_reached boolean NOT NULL,
      heard_at timestamptz NOT NULL,
      UNIQUE NULLS NOT DISTINCT (provider, account, pool, span)
    )
  `;
});

/** What was started on models that were balanced by what is left, and by which server: see `Balancing`. */
const Starts = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE plugin_usage.starts (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      server text NOT NULL,
      model text NOT NULL,
      at timestamptz NOT NULL
    )
  `;
});

export const migrations = { "0001_Tables": Tables, "0002_Starts": Starts };

export const topics = { days: { by_quarter: [] }, limits: { limits: [] } } satisfies Record<
  keyof typeof TOPICS,
  Topics[string]
>;
