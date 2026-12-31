import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** Who answers for models, and how they are chosen. */
export const models = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  // `models` are those that the provider lists. `own_key` is the credential that was written for the provider alone,
  // and counts only while it is also the `credential`.
  yield* sql`
    CREATE TABLE providers (
      name text PRIMARY KEY,
      base_url text NOT NULL,
      models text[] NOT NULL,
      protocol text,
      credential text,
      headers bytea,
      header_names text[] NOT NULL DEFAULT '{}',
      offers_all boolean NOT NULL DEFAULT true,
      own_key text
    )
  `;

  // What a person said of models. They may be about providers that are no rows, as they come from variables.
  yield* sql`
    CREATE TABLE provider_models (
      provider text,
      model text,
      own jsonb NOT NULL DEFAULT '{}',
      is_typed boolean NOT NULL DEFAULT false,
      PRIMARY KEY (provider, model)
    )
  `;

  yield* sql`
    CREATE TABLE profiles (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      name text NOT NULL,
      purpose text,
      engine text NOT NULL,
      model text NOT NULL,
      effort text,
      compact_at jsonb,
      max_steps integer,
      options jsonb NOT NULL DEFAULT '{}',
      handover text,
      next jsonb
    )
  `;
  yield* sql`CREATE UNIQUE INDEX profiles_name ON profiles (lower(name))`;

  // How a person wants a provider to look. Not in `providers`, as one that comes from a variable has no row there.
  yield* sql`
    CREATE TABLE provider_marks (
      provider text PRIMARY KEY,
      mark jsonb NOT NULL
    )
  `;

  // For which zones a provider is, by its name as with its look. One that has no row is in all of them. `all_zones` and
  // the zones that are named are as for a credential.
  yield* sql`
    CREATE TABLE provider_places (
      provider text PRIMARY KEY,
      all_zones boolean NOT NULL DEFAULT true
    )
  `;
  yield* sql`
    CREATE TABLE provider_zones (
      provider text REFERENCES provider_places (provider) ON DELETE CASCADE,
      zone_id uuid REFERENCES zones ON DELETE CASCADE,
      PRIMARY KEY (provider, zone_id)
    )
  `;

  // Its names are those of providers too. What the program said of itself last is in "state".
  yield* sql`
    CREATE TABLE harnesses (
      name text PRIMARY KEY,
      kind text NOT NULL,
      environment_id uuid REFERENCES environments ON DELETE SET NULL,
      folder text NOT NULL,
      program text,
      state jsonb,
      models jsonb NOT NULL DEFAULT '[]'
    )
  `;
});
