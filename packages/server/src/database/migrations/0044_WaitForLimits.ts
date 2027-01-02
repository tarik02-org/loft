import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** Whoever has said how long a switch is put off has said that it comes, however soon the limit lifts. */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  for (const table of ["global_settings", "zones", "projects", "settings_presets"]) {
    yield* sql`
      UPDATE ${sql(table)} SET settings = jsonb_set(settings, '{failover,waitMinutes}', '0')
      WHERE settings->'failover'->'delaySeconds' IS NOT NULL AND settings->'failover'->'waitMinutes' IS NULL
    `;
  }
});
