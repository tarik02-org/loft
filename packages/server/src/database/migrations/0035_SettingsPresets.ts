import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE settings_presets (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      name text NOT NULL UNIQUE,
      description text,
      mode text NOT NULL CHECK (mode IN ('default', 'enforced')),
      priority bigint NOT NULL,
      settings jsonb NOT NULL,
      created_at timestamptz NOT NULL,
      updated_at timestamptz NOT NULL
    )
  `;
  yield* sql`
    CREATE TABLE settings_preset_places (
      preset_id uuid NOT NULL REFERENCES settings_presets ON DELETE CASCADE,
      zone_id uuid REFERENCES zones ON DELETE CASCADE,
      project_id uuid REFERENCES projects ON DELETE CASCADE,
      CHECK (zone_id IS NULL OR project_id IS NULL),
      UNIQUE NULLS NOT DISTINCT (preset_id, zone_id, project_id)
    )
  `;
});
