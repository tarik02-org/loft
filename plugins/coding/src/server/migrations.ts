import type { Topics } from "@loft/plugin/server/Tables";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import type { TOPICS } from "../topics.ts";

/**
 * - `accounts`: whom Loft is on hosts. The token is a credential of Loft. `name` is one in its kind, by which settings
 *   speak of an account. `problem` is why it cannot be used: here, so that it is told as any other change. `opens` is
 *   what it is for on its host, as far as that was asked. Until `rest_until` its host is asked nothing, for the
 *   `rest_count`th time without an answer in between. `spent` has until when it takes no more of what it counts apart.
 * - `links`: what threads are about. Something is linked once in a thread, whichever account sees it, so links have the
 *   address of its host. `seen` is what was known at the last look, to tell what is new; `note` is what the thread
 *   wanted to do then. One that is `hidden` was taken away, and is not found by its branch again. `stirred_at` is when
 *   something happened to it last, or somebody looked at its thread: it is asked about by that. `mark` is what its host
 *   said of it, among many at once, before `seen` was read: while it says the same, there is nothing new. Nothing if it
 *   was not asked so, or Loft has changed `seen` since.
 * - `repositories`: what accounts may do in repositories, as far as their hosts were asked. `chosen_at` is when a person
 *   said that this account is to be used there: the last one that they said counts.
 * - `started_runs`: the runs on hosts that a thread has started itself, which it may cancel too. Repositories in lower case.
 * - `spoken`: what a thread has spoken of, by the item that does: a page, or a mention of Loft's.
 * `docs/internals/history.md` says   how it is filled.
 */
const Tables = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE plugin_coding.accounts (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      kind text NOT NULL,
      address text NOT NULL,
      credential text NOT NULL,
      person jsonb NOT NULL,
      created_at timestamptz NOT NULL,
      problem text,
      name text NOT NULL,
      opens jsonb NOT NULL DEFAULT '[]',
      UNIQUE (kind, address, credential),
      UNIQUE (kind, name)
    )
  `;
  yield* sql`
    CREATE TABLE plugin_coding.links (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      thread_id uuid NOT NULL REFERENCES threads ON DELETE CASCADE,
      account_id uuid NOT NULL REFERENCES plugin_coding.accounts ON DELETE CASCADE,
      repository text NOT NULL,
      kind text NOT NULL CHECK (kind IN ('pull', 'issue')),
      number integer NOT NULL,
      by text NOT NULL CHECK (by IN ('branch', 'agent', 'person')),
      note text,
      watched boolean NOT NULL DEFAULT false,
      watched_at timestamptz,
      hidden boolean NOT NULL DEFAULT false,
      glance jsonb,
      seen jsonb,
      problem text,
      looked_at timestamptz,
      created_at timestamptz NOT NULL,
      address text NOT NULL,
      stirred_at timestamptz NOT NULL,
      UNIQUE (thread_id, address, repository, kind, number)
    )
  `;
  yield* sql`
    CREATE TABLE plugin_coding.repositories (
      account_id uuid REFERENCES plugin_coding.accounts ON DELETE CASCADE,
      repository text,
      access text NOT NULL CHECK (access IN ('write', 'read', 'none')),
      asked_at timestamptz NOT NULL,
      chosen_at timestamptz,
      PRIMARY KEY (account_id, repository)
    )
  `;
  yield* sql`
    CREATE TABLE plugin_coding.spoken (
      branch_id uuid,
      position bigint,
      link text,
      said_at timestamptz NOT NULL,
      PRIMARY KEY (branch_id, position, link)
    )
  `;
});

const Marks = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE plugin_coding.links ADD COLUMN mark text`;
});

/**
 * `is_own` is whether the work of its thread is about it, and not only waits for it as for that of others. `ended_at` is
 * when it was seen merged or closed that had been open before; nothing for one that was over when it was linked.
 */
const Ends = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    ALTER TABLE plugin_coding.links ADD COLUMN is_own boolean NOT NULL DEFAULT true, ADD COLUMN ended_at timestamptz
  `;
});

// Keep the newest active watch (with its account, note and seen state), then a visible link, then a hidden one.
// Keep the first spelling, but ask the host again before trusting a mark.
const LinkIdentity = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    DO $$
    DECLARE duplicates record;
    BEGIN
      LOCK TABLE plugin_coding.links IN SHARE ROW EXCLUSIVE MODE;
      FOR duplicates IN
        SELECT array_agg(id ORDER BY hidden, watched DESC, watched_at DESC NULLS LAST,
            looked_at DESC NULLS LAST, created_at, id) AS ids,
          (array_agg(repository ORDER BY created_at, id))[1] AS spelling,
          bool_or(is_own AND NOT hidden) AS owned
        FROM plugin_coding.links
        GROUP BY thread_id, address, lower(repository), kind, number HAVING count(*) > 1
      LOOP
        DELETE FROM plugin_coding.links WHERE id = ANY(duplicates.ids[2:]);
        UPDATE plugin_coding.links SET repository = duplicates.spelling, is_own = duplicates.owned, mark = NULL
        WHERE id = duplicates.ids[1];
      END LOOP;
    END $$
  `;
  // The previous server still names the original constraint's columns in ON CONFLICT.
  yield* sql`
    CREATE UNIQUE INDEX links_by_item ON plugin_coding.links (thread_id, address, lower(repository), kind, number)
  `;
});

const WatchEvents = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE plugin_coding.links ADD COLUMN watch_events jsonb`;
});

// The last writer naming the literal key cannot run past core migration 0029.
const OneLinkKey = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE plugin_coding.links DROP CONSTRAINT links_thread_id_address_repository_kind_number_key`;
});

const PassiveWatches = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE plugin_coding.links ADD COLUMN passive boolean NOT NULL DEFAULT false`;
});

const Rests = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    ALTER TABLE plugin_coding.accounts
      ADD COLUMN rest_until timestamptz,
      ADD COLUMN rest_count integer NOT NULL DEFAULT 0,
      ADD COLUMN spent jsonb NOT NULL DEFAULT '{}'
  `;
});

/** Until when a server hears of its changes from its host, so that all servers need to look only rarely. */
const HeardUntil = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE plugin_coding.links ADD COLUMN heard_until timestamptz`;
});

const StartedRuns = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE plugin_coding.started_runs (
      thread_id uuid REFERENCES threads ON DELETE CASCADE,
      address text,
      repository text,
      run bigint,
      PRIMARY KEY (thread_id, address, repository, run)
    )
  `;
});

/** What the app sees of the tables, and the columns that only the server looks at. */
export const topics = {
  accounts: { accounts: ["rest_until", "rest_count", "spent"] },
  links: { links: ["seen", "looked_at", "stirred_at", "note", "watch_events", "mark", "heard_until"] },
  repositories: { repositories: ["asked_at"] },
  spoken: { spoken: [] },
  // They are in no table.
  statuses: {},
  mine: {},
  myIssues: {},
} satisfies Record<keyof typeof TOPICS, Topics[string]>;

export const migrations = {
  "0001_Tables": Tables,
  "0002_Marks": Marks,
  "0003_Ends": Ends,
  "0004_LinkIdentity": LinkIdentity,
  "0005_WatchEvents": WatchEvents,
  "0006_OneLinkKey": OneLinkKey,
  "0007_PassiveWatches": PassiveWatches,
  "0008_Rests": Rests,
  "0009_HeardUntil": HeardUntil,
  "0010_StartedRuns": StartedRuns,
};
