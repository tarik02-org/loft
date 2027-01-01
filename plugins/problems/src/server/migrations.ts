import type { Topics } from "@loft/plugin/server/Tables";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import type { TOPICS } from "../topics.ts";

/**
 * - `problems`: what hinders agents, each in the zone where it was reported. `wanted_by` is the report that the person is
 *   notified of, from `wanted_at` on until they answer. `begun_as` is the request that began `work_thread_id`.
 * - `reports`: what each thread said of one. `signature` has the tool and its error, by which it is compared.
 */
const Tables = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE plugin_problems.problems (
      id uuid PRIMARY KEY,
      zone_id uuid NOT NULL REFERENCES zones ON DELETE CASCADE,
      title text NOT NULL,
      state text NOT NULL,
      answer text,
      wanted_by uuid,
      wanted_at timestamptz,
      work_thread_id uuid REFERENCES threads ON DELETE SET NULL,
      begun_as uuid
    )
  `;
  yield* sql`
    CREATE TABLE plugin_problems.reports (
      id uuid PRIMARY KEY,
      problem_id uuid NOT NULL REFERENCES plugin_problems.problems ON DELETE CASCADE,
      thread_id uuid REFERENCES threads ON DELETE SET NULL,
      project_id uuid REFERENCES projects ON DELETE SET NULL,
      call_id text NOT NULL,
      signature text,
      place jsonb,
      severity text NOT NULL,
      wanted text NOT NULL,
      happened text NOT NULL,
      instead text,
      would_help text,
      tool text,
      plugin jsonb,
      environments jsonb NOT NULL,
      model text NOT NULL,
      harness text,
      loft text NOT NULL,
      created_at timestamptz NOT NULL,
      UNIQUE (thread_id, call_id)
    )
  `;
  yield* sql`CREATE INDEX reports_problem ON plugin_problems.reports (problem_id)`;
});

/** `problems.by_agent`: whether an agent has given the answer and the state, so that nobody takes them for the person's. */
const AnsweredByAgents = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE plugin_problems.problems ADD COLUMN by_agent boolean NOT NULL DEFAULT false`;
});

const CommentsAndEdits = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    ALTER TABLE plugin_problems.problems
      ADD COLUMN severity text,
      ADD COLUMN links text[] NOT NULL DEFAULT '{}'
  `;
  yield* sql`
    CREATE TABLE plugin_problems.comments (
      problem_id uuid NOT NULL REFERENCES plugin_problems.problems ON DELETE CASCADE,
      id uuid PRIMARY KEY,
      text text NOT NULL,
      by_agent boolean NOT NULL,
      thread_id uuid REFERENCES threads ON DELETE SET NULL,
      created_at timestamptz NOT NULL,
      updated_at timestamptz NOT NULL
    )
  `;
  yield* sql`CREATE INDEX comments_problem ON plugin_problems.comments (problem_id, created_at)`;
});

export const migrations = {
  "0001_Tables": Tables,
  "0002_AnsweredByAgents": AnsweredByAgents,
  "0003_CommentsAndEdits": CommentsAndEdits,
};

export const topics = {
  problems: { problems: ["wanted_by", "wanted_at", "begun_as"], reports: ["call_id", "signature"], comments: [] },
} satisfies Record<keyof typeof TOPICS, Topics[string]>;
