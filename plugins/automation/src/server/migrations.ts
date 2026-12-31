import type { Topics } from "@loft/plugin/server/Tables";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import type { TOPICS } from "../topics.ts";

/**
 * - `automations`: `thread_id` is the thread they go to, none when each starts its own. `made_by` and `call_id` are the
 *   thread and the call of the agent that made it, which makes it once. `hook_key` is in the address for requests, and
 *   what proves them is sealed. `ceiling` is whose word stands behind it, as Loft says it. `unproven` and `too_many` are
 *   requests that were turned away since one was let in, or since somebody changed the automation.
 *   `problem` is why its source could not look. `changed_at` is when a person last changed it or turned it on; none for
 *   one that is as it was made.
 * - `automation_things`: what is in what its source looks at, by the IDs that the source gives, and has been dealt with.
 *   One that a look has not found `is_missing`, and is forgotten if the next one does not find it either.
 * - `automation_runs`: `key` names what it ran for, so nothing runs twice for the same.
 */
const Tables = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE plugin_automation.automations (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      title text NOT NULL,
      prompt text NOT NULL,
      trigger jsonb NOT NULL,
      destination jsonb NOT NULL,
      thread_id uuid REFERENCES threads ON DELETE CASCADE,
      is_on boolean NOT NULL,
      made_by uuid REFERENCES threads ON DELETE SET NULL,
      call_id text,
      next_at timestamptz,
      hook_key uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE,
      hook_secret bytea,
      created_at timestamptz NOT NULL,
      project_id uuid NOT NULL REFERENCES projects ON DELETE CASCADE,
      ceiling jsonb,
      unproven integer NOT NULL DEFAULT 0,
      too_many integer NOT NULL DEFAULT 0,
      refused_at timestamptz,
      problem text,
      changed_at timestamptz,
      UNIQUE (made_by, call_id)
    )
  `;
  yield* sql`
    CREATE INDEX automations_due ON plugin_automation.automations (next_at)
    WHERE is_on AND (next_at IS NOT NULL)
  `;
  yield* sql`CREATE INDEX automations_by_project ON plugin_automation.automations (project_id)`;
  yield* sql`
    CREATE TABLE plugin_automation.automation_things (
      automation_id uuid NOT NULL REFERENCES plugin_automation.automations ON DELETE CASCADE,
      thing text NOT NULL,
      is_missing boolean NOT NULL DEFAULT false,
      PRIMARY KEY (automation_id, thing)
    )
  `;
  yield* sql`
    CREATE TABLE plugin_automation.automation_runs (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      automation_id uuid NOT NULL REFERENCES plugin_automation.automations ON DELETE CASCADE,
      key text NOT NULL,
      state text NOT NULL CHECK (state IN ('Started', 'Skipped', 'Failed')),
      thread_id uuid REFERENCES threads ON DELETE SET NULL,
      detail text,
      created_at timestamptz NOT NULL,
      UNIQUE (automation_id, key)
    )
  `;
  yield* sql`
    CREATE INDEX automation_runs_latest
    ON plugin_automation.automation_runs (automation_id, created_at DESC)
  `;
});

/** `missed` is how often it would have run since `missed_since`, had it not been paused; none once its agent was told. */
const Missed = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    ALTER TABLE plugin_automation.automations
    ADD COLUMN missed integer NOT NULL DEFAULT 0, ADD COLUMN missed_since timestamptz
  `;
});

export const migrations = { "0001_Tables": Tables, "0002_Missed": Missed };

export const topics = {
  automations: { automations: ["hook_secret"], automation_runs: [] },
} satisfies Record<keyof typeof TOPICS, Topics[string]>;
