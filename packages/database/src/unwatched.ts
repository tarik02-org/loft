import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlError from "effect/sql/SqlError";

import { isConflict } from "./statements.ts";
import { rows } from "./Store.ts";

/** What the triggers are called that tell of changes in tables. A server makes those that are not there at each start. */
export const TELLS = "loft_tell_";

const asTriggers = rows(
  Schema.Struct({ schema: Schema.String, name: Schema.String, table: Schema.String, made: Schema.String }),
);

/**
 * Migrations that no such trigger on the tables of a schema is in the way of: PostgreSQL refuses to change a column that a
 * trigger looks at. Most look at none that changes, and so they stay: another server may go on beside this one, and hears
 * of changes by them. Where one fails, it runs again without them, and they come back after it. Without a schema it is the
 * one of names without any.
 */
export const unwatched = <A, E, R>(
  schema: string | null,
  migrations: Readonly<Record<string, Effect.Effect<A, E, R>>>,
) =>
  Object.fromEntries(
    Object.entries(migrations).map(([name, migration]) => [
      name,
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const done = yield* sql.withTransaction(migration).pipe(
          Effect.as(true),
          // BOUNDARY: A migration can fail with any E. Only a SQL conflict must retry the whole transaction.
          Effect.catchIf(
            (error) => !(SqlError.isSqlError(error) && isConflict(error)),
            () => Effect.succeed(false),
          ),
        );
        if (!done) {
          const triggers = yield* stopWatching(schema);
          yield* migration;
          yield* watchAgain(triggers);
        }
      }),
    ]),
  );

const stopWatching = Effect.fnUntraced(function* (schema: string | null) {
  const sql = yield* SqlClient.SqlClient;
  const triggers = yield* sql`
    SELECT n.nspname AS schema, t.tgname AS name, c.relname AS "table", pg_get_triggerdef(t.oid) AS made
    FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = coalesce(${schema}, current_schema()) AND starts_with(t.tgname, ${TELLS})
  `.pipe(asTriggers);
  for (const { schema: found, name, table } of triggers) {
    yield* sql`DROP TRIGGER ${sql(name)} ON ${sql(found)}.${sql(table)}`;
  }
  return triggers;
});

/** One that looks at what is gone now has no place any more. The server makes another one as it starts. */
const watchAgain = Effect.fnUntraced(function* (triggers: Effect.Success<ReturnType<typeof stopWatching>>) {
  const sql = yield* SqlClient.SqlClient;
  yield* Effect.forEach(
    triggers,
    ({ made }) =>
      sql
        .withTransaction(sql.unsafe(made))
        .pipe(Effect.catchTag("SqlError", (error) => (isConflict(error) ? Effect.fail(error) : Effect.void))),
    { discard: true },
  );
});
