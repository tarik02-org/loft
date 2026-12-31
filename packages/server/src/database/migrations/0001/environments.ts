import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** Where commands run, and what Loft makes such places from. */
export const environments = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  // With `removed_at`, what ran there is still a part of conversations, but its name is free again. `copies` is whether
  // files that are shown from there are copied, where a person says it, and `folder` where work in it usually is.
  yield* sql`
    CREATE TABLE environments (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      name text NOT NULL,
      target jsonb NOT NULL,
      removed_at timestamptz,
      copies text,
      folder text,
      all_zones boolean NOT NULL DEFAULT false
    )
  `;
  yield* sql`CREATE UNIQUE INDEX environments_name_key ON environments (name) WHERE removed_at IS NULL`;

  yield* sql`
    CREATE TABLE environment_zones (
      environment_id uuid REFERENCES environments ON DELETE CASCADE,
      zone_id uuid REFERENCES zones ON DELETE CASCADE,
      PRIMARY KEY (environment_id, zone_id)
    )
  `;

  yield* sql`
    CREATE TABLE machine_templates (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      name text NOT NULL UNIQUE,
      spec jsonb NOT NULL,
      all_zones boolean NOT NULL DEFAULT false
    )
  `;

  yield* sql`
    CREATE TABLE machine_template_zones (
      template_id uuid REFERENCES machine_templates ON DELETE CASCADE,
      zone_id uuid REFERENCES zones ON DELETE CASCADE,
      PRIMARY KEY (template_id, zone_id)
    )
  `;
});
