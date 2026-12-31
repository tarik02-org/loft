import type { Topics } from "@loft/plugin/server/Tables";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import type { TOPICS } from "../topics.ts";

/**
 * - `domain`: the one below which all portals are.
 * - `portals`: until `until`, or until somebody closes them. One leads to a `port` of an environment, or to a craft, which
 *   nothing refers to here: the tables of that plugin need not be there. Whoever has been let in shows the `secret`, which is sealed;
 *   `hash` is what it is known by. A `label` is never given twice while there is one.
 * - `words`: each lets the person into a portal once, for a moment.
 */
const Tables = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE plugin_portal.domain (
      is_only boolean PRIMARY KEY DEFAULT true CHECK (is_only),
      name text NOT NULL
    )
  `;
  yield* sql`
    CREATE TABLE plugin_portal.portals (
      id uuid PRIMARY KEY,
      project_id uuid NOT NULL REFERENCES projects ON DELETE CASCADE,
      environment_id uuid REFERENCES environments ON DELETE CASCADE,
      port integer CHECK (port BETWEEN 1 AND 65535),
      craft_id uuid,
      name text NOT NULL,
      audience text NOT NULL,
      label text NOT NULL UNIQUE,
      secret bytea NOT NULL,
      hash text NOT NULL,
      until timestamptz,
      opened_at timestamptz NOT NULL,
      CHECK ((craft_id IS NULL) = (port IS NOT NULL) AND (port IS NULL) = (environment_id IS NULL))
    )
  `;
  yield* sql`
    CREATE TABLE plugin_portal.words (
      hash text PRIMARY KEY,
      portal_id uuid NOT NULL REFERENCES plugin_portal.portals ON DELETE CASCADE,
      until timestamptz NOT NULL
    )
  `;
});

export const migrations = { "0001_Tables": Tables };

export const topics = {
  portals: { portals: ["secret", "hash"] },
  domain: { domain: [] },
} satisfies Record<keyof typeof TOPICS, Topics[string]>;
