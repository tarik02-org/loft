import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** Plugins that did not come with Loft, with their files: so each server on the database has them, and a copy of it too. */
export const plugins = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  // Of each there is what was added last and what was there before. `problem` says why one did not start: it is passed
  // over. `signed_by` is a public key, or `loft`; null if nobody has signed it.
  yield* sql`
    CREATE TABLE plugin_builds (
      hash text PRIMARY KEY,
      plugin_id text NOT NULL,
      manifest jsonb NOT NULL,
      file bytea NOT NULL,
      problem text,
      signed_by text,
      added_at timestamptz NOT NULL
    )
  `;
  yield* sql`CREATE INDEX plugin_builds_plugin ON plugin_builds (plugin_id, added_at DESC)`;

  // Where they are from.
  yield* sql`
    CREATE TABLE plugin_sources (
      plugin_id text PRIMARY KEY,
      source jsonb NOT NULL,
      updates_itself boolean NOT NULL DEFAULT false,
      is_kept boolean NOT NULL DEFAULT false,
      looked_at timestamptz NOT NULL
    )
  `;

  // Builds that somebody looked at or that are newer.
  yield* sql`
    CREATE TABLE found_plugins (
      hash text PRIMARY KEY,
      plugin_id text NOT NULL,
      manifest jsonb NOT NULL,
      file bytea NOT NULL,
      source jsonb NOT NULL,
      changes text,
      page text,
      signed_by text,
      found_at timestamptz NOT NULL
    )
  `;

  // Whose keys a person trusts, and what they call them.
  yield* sql`CREATE TABLE plugin_publishers (key text PRIMARY KEY, name text NOT NULL)`;
});
