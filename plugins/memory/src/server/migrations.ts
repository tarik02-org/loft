import type { Topics } from "@loft/plugin/server/Tables";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import type { TOPICS } from "../topics.ts";

/**
 * - `memories`: what agents keep between conversations. All but global ones have a zone, whatever else they are for;
 *   those of a project may have none.
 * - `memory_batches`: changes that were made together. `call_id` is the call of the agent that made them, which makes
 *   them once.
 * - `memory_steps`: what each did to one memory. There is no reference to it, as it may be gone.
 * - `dreams`: for each place, by its key, how the last Dream there does, or that one is wanted. `project_id` is the one
 *   that all of its threads are in, and `asked_as` the request of a person who began it.
 * - `dream_plan`: one row, with when Dream goes over all places by itself.
 */
const Tables = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE plugin_memory.memories (
      id uuid PRIMARY KEY,
      version integer NOT NULL,
      name text NOT NULL,
      description text NOT NULL,
      type text NOT NULL,
      body text NOT NULL,
      origins jsonb NOT NULL,
      scope text NOT NULL,
      zone_id uuid REFERENCES zones,
      project_id uuid REFERENCES projects ON DELETE CASCADE,
      repository text,
      environment_id uuid REFERENCES environments ON DELETE CASCADE,
      pinned boolean NOT NULL,
      by_agent boolean NOT NULL,
      thread_id uuid REFERENCES threads ON DELETE SET NULL,
      created_at timestamptz NOT NULL,
      changed_at timestamptz NOT NULL,
      last_read_at timestamptz,
      read_count integer NOT NULL DEFAULT 0,
      UNIQUE NULLS NOT DISTINCT (zone_id, scope, project_id, repository, environment_id, name),
      CONSTRAINT memories_project_check CHECK ((scope = 'Project') = (project_id IS NOT NULL)),
      CONSTRAINT memories_repository_check CHECK ((scope = 'Repository') = (repository IS NOT NULL)),
      CONSTRAINT memories_environment_check CHECK ((scope = 'Environment') = (environment_id IS NOT NULL)),
      CONSTRAINT memories_zone_check CHECK ((scope = 'Global') = (zone_id IS NULL))
    )
  `;
  yield* sql`
    CREATE TABLE plugin_memory.memory_batches (
      id uuid PRIMARY KEY,
      seq bigint GENERATED ALWAYS AS IDENTITY,
      message text NOT NULL,
      by_agent boolean NOT NULL,
      thread_id uuid REFERENCES threads ON DELETE SET NULL,
      call_id text,
      undoes uuid REFERENCES plugin_memory.memory_batches ON DELETE SET NULL,
      undone boolean NOT NULL DEFAULT false,
      created_at timestamptz NOT NULL,
      UNIQUE (thread_id, call_id)
    )
  `;
  yield* sql`
    CREATE TABLE plugin_memory.memory_steps (
      batch_id uuid REFERENCES plugin_memory.memory_batches ON DELETE CASCADE,
      position integer,
      memory_id uuid NOT NULL,
      before jsonb,
      after jsonb,
      merged_into uuid,
      PRIMARY KEY (batch_id, position)
    )
  `;
  yield* sql`
    CREATE TABLE plugin_memory.dreams (
      place text PRIMARY KEY,
      scope jsonb NOT NULL,
      state text NOT NULL CHECK (state IN ('Waiting', 'Working', 'Done', 'Failed')),
      work jsonb,
      thread_id uuid REFERENCES threads ON DELETE SET NULL,
      project_id uuid REFERENCES projects ON DELETE SET NULL,
      began_at timestamptz,
      asked_as uuid,
      problem text
    )
  `;
  yield* sql`
    CREATE TABLE plugin_memory.dream_plan (
      is_only boolean PRIMARY KEY DEFAULT true CHECK (is_only),
      plan jsonb,
      next_at timestamptz,
      last_at timestamptz
    )
  `;
  yield* sql`INSERT INTO plugin_memory.dream_plan DEFAULT VALUES`;
});

export const migrations = { "0001_Tables": Tables };

export const topics = {
  memories: { memories: [], memory_batches: [] },
  dreams: { dreams: ["asked_as"], dream_plan: [] },
} satisfies Record<keyof typeof TOPICS, Topics[string]>;
