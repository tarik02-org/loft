import type { Topics } from "@loft/plugin/server/Tables";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import type { TOPICS } from "../topics.ts";

/**
 * - `documents`: what was read of models.dev since the snapshot, as `Knowledge.ts` has it: `makers`, and services as
 *   `service:<their name there>`. `version` is the ETag or hash that each had.
 * - `refreshing`: one row, for all servers on this database. `next_at` is null until the first time.
 */
const Tables = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE plugin_models_dev.documents (
      name text PRIMARY KEY,
      version text NOT NULL,
      data jsonb NOT NULL,
      read_at timestamptz NOT NULL
    )
  `;
  yield* sql`
    CREATE TABLE plugin_models_dev.refreshing (
      id boolean PRIMARY KEY DEFAULT true CHECK (id),
      is_on boolean NOT NULL DEFAULT true,
      next_at timestamptz,
      refreshed_at timestamptz,
      problem text
    )
  `;
  yield* sql`INSERT INTO plugin_models_dev.refreshing DEFAULT VALUES`;
});

export const migrations = { "0001_Tables": Tables };

export const topics = { freshness: { refreshing: ["next_at"] } } satisfies Record<keyof typeof TOPICS, Topics[string]>;
