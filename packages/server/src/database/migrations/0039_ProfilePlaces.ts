import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    ALTER TABLE profiles
      ADD COLUMN all_zones boolean NOT NULL DEFAULT true,
      ADD COLUMN project_id uuid REFERENCES projects ON DELETE CASCADE
  `;
  yield* sql`
    CREATE TABLE profile_zones (
      profile_id uuid REFERENCES profiles ON DELETE CASCADE,
      zone_id uuid REFERENCES zones ON DELETE CASCADE,
      PRIMARY KEY (profile_id, zone_id)
    )
  `;
  yield* sql`DROP INDEX profiles_name`;
  yield* sql`CREATE INDEX profiles_name ON profiles (lower(name))`;
});
