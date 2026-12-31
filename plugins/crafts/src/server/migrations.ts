import type { Topics } from "@loft/plugin/server/Tables";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import type { TOPICS } from "../topics.ts";

/**
 * - `crafts`: a row for each file that an agent has shown. `file` is what the file is called in a mention, which has the
 *   project in it.
 * - `versions`: what the page was each time, with all that it needs in it.
 */
const Tables = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE plugin_crafts.crafts (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      project_id uuid NOT NULL REFERENCES projects ON DELETE CASCADE,
      file text NOT NULL UNIQUE,
      title text NOT NULL,
      shown_at timestamptz NOT NULL
    )
  `;
  yield* sql`CREATE INDEX crafts_project ON plugin_crafts.crafts (project_id)`;
  yield* sql`
    CREATE TABLE plugin_crafts.versions (
      craft_id uuid NOT NULL REFERENCES plugin_crafts.crafts ON DELETE CASCADE,
      number integer NOT NULL,
      page text NOT NULL,
      shown_at timestamptz NOT NULL,
      PRIMARY KEY (craft_id, number)
    )
  `;
});

export const migrations = { "0001_Tables": Tables };

export const topics = { crafts: { crafts: [], versions: [] } } satisfies Record<keyof typeof TOPICS, Topics[string]>;
