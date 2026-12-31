import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Whoever writes a row says its times, and who ends a session forgets its browsers. A database from before that still has
 * a default for each time, and a trigger for the browsers: with this it has the same tables as a new one, which has
 * nothing to lose here. Those of the plugins that come with Loft are among them; what else there is stays as it is.
 *
 * Versions from before leave the times out, so none of them can go on after it. None was released.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // Triggers write a row of `notices`, and versions from before the tables of migrations.
  yield* sql`
    DO $$
    DECLARE one record;
    BEGIN
      FOR one IN
        SELECT c.oid::regclass AS "table", a.attname AS "column"
        FROM pg_attrdef d
          JOIN pg_attribute a ON a.attrelid = d.adrelid AND a.attnum = d.adnum
          JOIN pg_class c ON c.oid = d.adrelid
          JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE a.atttypid = 'timestamptz'::regtype
          AND pg_get_expr(d.adbin, d.adrelid) ~ '^(now|clock_timestamp)'
          AND (
            (n.nspname = current_schema() AND c.relname NOT IN ('notices', 'effect_sql_migrations'))
            OR (c.relname <> 'migrations' AND n.nspname IN (
              'plugin_aperture', 'plugin_automation', 'plugin_bitwarden', 'plugin_chat',
              'plugin_coding', 'plugin_contacts', 'plugin_crafts', 'plugin_memory',
              'plugin_microsandbox', 'plugin_models_dev', 'plugin_portal', 'plugin_slack',
              'plugin_ssh', 'plugin_telegram'
            ))
          )
        ORDER BY 1
      LOOP
        EXECUTE format('ALTER TABLE %s ALTER COLUMN %I DROP DEFAULT', one."table", one."column");
      END LOOP;
    END
    $$
  `;
  yield* sql`DROP TRIGGER IF EXISTS forget_devices ON sessions`;
  yield* sql`DROP FUNCTION IF EXISTS loft_forget_devices()`;
});
