// @module-tag database
import { runMigrations } from "@loft/database/migrating";
import { DatabaseTest } from "@loft/database/testing/DatabaseTest";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import type { SqlError } from "effect/sql/SqlError";
import { expect, it } from "@effect/vitest";

import { migrate, migrations } from "./Database.ts";
import { sameTables } from "./sameTables.ts";

const RAN = "effect_sql_migrations";
type Changing = Effect.Effect<unknown, SqlError, SqlClient.SqlClient>;
const doing = (statement: string): Changing => Effect.flatMap(SqlClient.SqlClient, (sql) => sql.unsafe(statement));

const HARBOURS = "CREATE TABLE harbours (id integer PRIMARY KEY, name text NOT NULL, depth integer)";
const BOATS = "CREATE TABLE boats (id integer PRIMARY KEY, harbour_id integer NOT NULL REFERENCES harbours (id))";
const made = (...statements: ReadonlyArray<string>) => ({
  "0001_Harbours": Effect.asVoid(Effect.forEach(statements, doing)),
});

/** What a build with these tables says of a database with those; nothing if it can work with them. */
const toldOf = Effect.fnUntraced(
  function* (build: ReadonlyArray<string>, there: ReadonlyArray<string>) {
    yield* runMigrations("ran", made(...there));
    const told = yield* sameTables("ran", made(...build)).pipe(
      Effect.as(undefined),
      Effect.catchTag("OtherTables", ({ message }) => Effect.succeed(message)),
    );
    const sql = yield* SqlClient.SqlClient;
    const schemas = yield* sql<{ name: string }>`SELECT nspname AS name FROM pg_namespace WHERE nspname LIKE 'loft%'`;
    expect(schemas).toEqual([]);
    return told;
  },
  Effect.provide(DatabaseTest),
  Effect.scoped,
);

it.live("finds the tables of Loft to be those that it made itself", () =>
  Effect.andThen(migrate, sameTables(RAN, migrations)).pipe(Effect.provide(DatabaseTest), Effect.scoped),
);

it.live("lets a build start on an empty database", () =>
  sameTables(RAN, migrations).pipe(Effect.provide(DatabaseTest), Effect.scoped),
);

it.live("takes no notice of what the database has beside what the build knows", () =>
  Effect.gen(function* () {
    const more = [HARBOURS, BOATS, "ALTER TABLE harbours ADD COLUMN lights integer CHECK (lights > 0)"];
    expect(yield* toldOf([HARBOURS], more)).toBeUndefined();
    // The order in which columns came is no matter either.
    const other = "CREATE TABLE harbours (depth integer, name text NOT NULL, id integer PRIMARY KEY)";
    expect(yield* toldOf([HARBOURS, BOATS], [other, BOATS])).toBeUndefined();
  }),
);

it.live("says what a build could not work with", () =>
  Effect.gen(function* () {
    const added = `${HARBOURS.slice(0, -1)}, lights integer)`;
    expect(yield* toldOf([added, BOATS], [HARBOURS])).toMatch(/there is no boats; there is no harbours\.lights\./);
    const typed = HARBOURS.replace("depth integer", "depth text NOT NULL");
    expect(yield* toldOf([typed], [HARBOURS])).toContain("harbours.depth is integer, and not text NOT NULL");
    expect(yield* toldOf([HARBOURS], [`${HARBOURS.slice(0, -1)}, lights integer NOT NULL)`])).toContain(
      "harbours.lights is needed, which the build does not know",
    );
    const usual = HARBOURS.replace("name text NOT NULL", "name text NOT NULL DEFAULT 'quay'");
    expect(yield* toldOf([usual], [HARBOURS])).toContain("harbours.name has no default");
    const checked = (depth: number) => `${HARBOURS.slice(0, -1)}, CHECK (depth < ${depth}))`;
    expect(yield* toldOf([checked(20)], [checked(10)])).toMatch(
      /there is no CHECK \(\(depth < 20\)\) on harbours; there is CHECK \(\(depth < 10\)\) on harbours/,
    );
    const unique = "CREATE UNIQUE INDEX ON harbours (name) WHERE depth > 3";
    expect(yield* toldOf([HARBOURS, unique], [HARBOURS])).toMatch(/there is no UNIQUE INDEX btree \(name\) .*harbours/);
  }),
);

it.live("does not run, nor compare, a migration that the database has not had", () =>
  Effect.gen(function* () {
    yield* runMigrations("ran", made(HARBOURS));
    yield* sameTables("ran", { ...made(HARBOURS), "0002_Boats": Effect.asVoid(doing(BOATS)) });
    const sql = yield* SqlClient.SqlClient;
    expect(yield* sql`SELECT to_regclass('boats') AS name`).toEqual([{ name: null }]);
  }).pipe(Effect.provide(DatabaseTest), Effect.scoped),
);
