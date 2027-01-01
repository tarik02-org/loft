import * as ErrorText from "@loft/utils/ErrorText";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Migrator from "effect/sql/Migrator";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlError from "effect/sql/SqlError";

import { oneAtATime } from "./oneAtATime.ts";
import { isConflict } from "./statements.ts";
import { rows } from "./Store.ts";

// Effect's `Migrator` runs only what has a higher number than all that ran, and says nothing of the rest. Branches are
// merged as they are ready, so here each migration runs that a database lacks. The table is that of `Migrator`: a version
// of Loft from before this one goes on with it.

/** By number and name, such as `0001_Notes`. */
type Migrations<E> = Readonly<Record<string, Effect.Effect<void, E, SqlClient.SqlClient>>>;

const asRan = rows(Schema.Struct({ id: Schema.Int, name: Schema.String }));

/** What is to be done takes something away that another server works with. */
export class NotAlone extends Schema.TaggedError<NotAlone>()("NotAlone", { message: Schema.String }) {}

const refused = (message: string) => new Migrator.MigrationError({ kind: "BadState", message });

const parsed = (key: string) => {
  const at = key.indexOf("_");
  return { key, id: Number(key.slice(0, at)), name: key.slice(at + 1) };
};

/**
 * What ran in the database, and which of these it lacks, both by their numbers. `keys` are those of the migrations. The
 * table has to be there.
 */
export const compareMigrations = Effect.fn("compareMigrations")(function* (table: string, keys: ReadonlyArray<string>) {
  const sql = yield* SqlClient.SqlClient;
  const ran = yield* asRan(sql`SELECT migration_id AS id, name FROM ${sql(table)} ORDER BY migration_id`);
  const all = keys.map(parsed).toSorted((one, other) => one.id - other.id);
  for (const [index, { id, key, name }] of all.entries()) {
    const twin = all[index + 1];
    if (twin?.id === id) {
      return yield* refused(`${key} and ${twin.key} have the same number. One of them needs another`);
    }
    const before = ran.find((one) => one.id === id);
    if (before !== undefined && before.name !== name) {
      return yield* refused(
        `Migration ${id} is ${name}, but ${before.name} ran in this database under that number. One of them needs another`,
      );
    }
  }
  return {
    ran,
    lacking: all.filter(({ id }) => ran.every((one) => one.id !== id)),
    unknown: ran.filter(({ id }) => all.every((one) => one.id !== id)),
  };
});

interface MigratingOptions {
  /**
   * Those after which a version that does not have them cannot work any more. All others only add, so that two versions
   * can work beside each other while one takes the place of the other.
   */
  readonly takingAway: ReadonlyArray<string>;
  /** Whether no server works on the database. */
  readonly isAlone: Effect.Effect<boolean, SqlError.SqlError, SqlClient.SqlClient>;
}
const ADDING: MigratingOptions = { takingAway: [], isAlone: Effect.succeed(true) };

/**
 * So long a migration waits for a table that a server works on. It is less than after what PostgreSQL ends one of two that
 * wait for each other, a second, which may be the server's. All who come to the table after it wait for as long.
 */
const GIVES_WAY = Duration.millis(700);
/** Then all of it begins anew. It is over before the launcher gives a version up. */
const AGAIN = { times: 40, schedule: Schedule.jittered(Schedule.spaced("1 second")) };
const isInTheWay = (error: unknown): boolean => {
  const said = ErrorText.causesOf(error).find(SqlError.isSqlError);
  return said !== undefined && isConflict(said);
};

/**
 * Runs all that the database lacks, or nothing if one fails. Another server may work on the database meanwhile, which goes
 * before.
 */
export const runMigrations = Effect.fn("runMigrations")(function* <E>(
  table: string,
  migrations: Migrations<E>,
  { takingAway, isAlone }: MigratingOptions = ADDING,
) {
  const sql = yield* SqlClient.SqlClient;
  yield* Effect.gen(function* () {
    // oxlint-disable-next-line loft/time-from-clock -- Builds from before write a row without its time.
    yield* sql`
      CREATE TABLE IF NOT EXISTS ${sql(table)} (
        migration_id integer PRIMARY KEY,
        created_at timestamptz NOT NULL DEFAULT now(),
        name text NOT NULL
      )
    `;
    // `Migrator`, in an older version, knows only this lock.
    yield* sql`LOCK TABLE ${sql(table)} IN ACCESS EXCLUSIVE MODE`;
    // Not before that: who starts at the same time is waited for.
    yield* sql`SELECT set_config('lock_timeout', ${String(Duration.toMillis(GIVES_WAY))}, true)`;
    yield* sql`ALTER TABLE ${sql(table)} ADD COLUMN IF NOT EXISTS takes_away boolean NOT NULL DEFAULT false`;
    const { ran, lacking, unknown } = yield* compareMigrations(table, Object.keys(migrations));
    const took = yield* asRan(sql`SELECT migration_id AS id, name FROM ${sql(table)} WHERE takes_away`);
    const missed = took.find(({ id }) => unknown.some((one) => one.id === id));
    if (missed !== undefined) {
      return yield* refused(
        `The database is of a newer version of Loft, whose migration ${missed.id}_${missed.name} took away what this one needs. Start that version, or restore a copy of the database from before it`,
      );
    }
    const taking = lacking.find(({ key }) => takingAway.includes(key));
    if (taking !== undefined && ran.length > 0 && !(yield* isAlone)) {
      return yield* new NotAlone({
        message: `Another server works on this database, and could not go on after migration ${taking.key}. Stop it first. If it is gone already, PostgreSQL has not noticed yet: docs/server/updates.md says how to end its connection`,
      });
    }
    if (unknown.length > 0) {
      yield* Effect.logWarning("The database was changed by a version of Loft that has more migrations", {
        table,
        row: unknown.map(({ id, name }) => `${id}_${name}`).join(", "),
      });
    }
    for (const { id, name, key } of lacking) {
      yield* (migrations[key] ?? Effect.void).pipe(
        // BOUNDARY: Migrations may fail with any E; the runner must identify the failed migration and retain its cause.
        Effect.mapError((cause): Migrator.MigrationError =>
          // One that refuses says why.
          cause instanceof Migrator.MigrationError
            ? cause
            : new Migrator.MigrationError({ kind: "Failed", message: `Migration ${key} failed`, cause }),
        ),
        Effect.withSpan(`Migration ${key}`),
      );
      yield* sql`INSERT INTO ${sql(table)} (migration_id, name, takes_away)
        VALUES (${id}, ${name}, ${takingAway.includes(key)})`;
    }
    return undefined;
    // Whoever else starts just now waits, and then finds all of it done.
  }).pipe(oneAtATime(table), Effect.retry({ ...AGAIN, while: isInTheWay }));
});
