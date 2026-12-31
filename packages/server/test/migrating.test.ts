// @module-tag database
import { DatabaseTest } from "@loft/database/testing/DatabaseTest";
import { runMigrations } from "@loft/database/migrating";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Logger from "effect/Logger";
import * as Migrator from "effect/sql/Migrator";
import * as SqlClient from "effect/sql/SqlClient";
import { expect, it } from "@effect/vitest";

const TABLE = "ran";
/** Writes down that it ran, which `ran` alone does not prove. */
const notes = Effect.flatMap(
  SqlClient.SqlClient,
  (sql) => sql`CREATE TABLE IF NOT EXISTS notes (n serial PRIMARY KEY, note text NOT NULL)`,
);
const says = (note: string) =>
  Effect.asVoid(Effect.flatMap(SqlClient.SqlClient, (sql) => sql`INSERT INTO notes (note) VALUES (${note})`));
const keysOf = (...keys: ReadonlyArray<string>) => Object.fromEntries(keys.map((key) => [key, says(key)]));

const told = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const all = yield* sql<{ note: string }>`SELECT note FROM notes ORDER BY n`;
  return all.map(({ note }) => note);
});
const run = <A, E>(effect: Effect.Effect<A, E, SqlClient.SqlClient>) =>
  Effect.andThen(notes, effect).pipe(Effect.provide(DatabaseTest), Effect.scoped);

it.live("runs what a database lacks in the order of numbers, once each, wherever the numbers have gaps", () =>
  Effect.gen(function* () {
    const seen = yield* run(
      Effect.gen(function* () {
        yield* runMigrations(TABLE, keysOf("0004_Four", "0001_One"));
        const first = yield* told;
        yield* runMigrations(TABLE, keysOf("0010_Ten", "0001_One", "0003_Three", "0004_Four", "0009_Nine"));
        yield* runMigrations(TABLE, keysOf("0010_Ten", "0001_One", "0003_Three", "0004_Four", "0009_Nine"));
        return { first, all: yield* told };
      }),
    );
    expect(seen.first).toEqual(["0001_One", "0004_Four"]);
    expect(seen.all).toEqual(["0001_One", "0004_Four", "0003_Three", "0009_Nine", "0010_Ten"]);
  }),
);

const older = (...keys: ReadonlyArray<string>) =>
  Migrator.make({})({ loader: Migrator.fromRecord(keysOf(...keys)), table: TABLE });

it.live("goes on in a database of a version that had Effect's migrator, and lets that go on after it", () =>
  Effect.gen(function* () {
    const seen = yield* run(
      Effect.gen(function* () {
        yield* older("0001_One", "0003_Three");
        yield* runMigrations(TABLE, keysOf("0001_One", "0002_Two", "0003_Three", "0004_Four"));
        yield* older("0001_One", "0003_Three");
        return yield* told;
      }),
    );
    expect(seen).toEqual(["0001_One", "0003_Three", "0002_Two", "0004_Four"]);
  }),
);

it.live("starts on a database that is newer, and says what it does not know", () =>
  Effect.gen(function* () {
    const said: Array<unknown> = [];
    const logger = Logger.make(({ message }) => said.push(message));
    const seen = yield* run(
      Effect.gen(function* () {
        yield* runMigrations(TABLE, keysOf("0001_One", "0002_Two"));
        yield* runMigrations(TABLE, keysOf("0001_One")).pipe(
          Effect.provideService(Logger.CurrentLoggers, new Set([logger])),
        );
        return yield* told;
      }),
    );
    expect(seen).toEqual(["0001_One", "0002_Two"]);
    expect(JSON.stringify(said)).toContain("2_Two");
  }),
);

it.live(
  "takes nothing away while another server works on the database, and lets none start after it that needs it",
  () =>
    Effect.gen(function* () {
      const seen = yield* run(
        Effect.gen(function* () {
          const [before, after] = [keysOf("0001_One"), keysOf("0001_One", "0002_Fewer")];
          const taking = (isAlone: boolean) =>
            runMigrations(TABLE, after, { takingAway: ["0002_Fewer"], isAlone: Effect.succeed(isAlone) });
          yield* runMigrations(TABLE, before);
          const early = yield* Effect.flip(taking(false));
          const untouched = yield* told;
          yield* taking(true);
          // What ran is no reason to refuse anybody who knows of it.
          yield* taking(false);
          const late = yield* Effect.flip(runMigrations(TABLE, before));
          return { early: early.message, untouched, late: late.message, told: yield* told };
        }),
      );
      expect(seen.early).toContain("Another server works on this database");
      expect(seen.untouched).toEqual(["0001_One"]);
      expect(seen.late).toContain("2_Fewer took away what this one needs");
      expect(seen.told).toEqual(["0001_One", "0002_Fewer"]);
    }),
);

it.live("refuses a number that is taken by another migration, here or in the database, and names both", () =>
  Effect.gen(function* () {
    const seen = yield* run(
      Effect.gen(function* () {
        const twice = yield* Effect.flip(runMigrations(TABLE, keysOf("0001_One", "0001_Other")));
        yield* runMigrations(TABLE, keysOf("0001_One", "0002_Two"));
        const other = yield* Effect.flip(runMigrations(TABLE, keysOf("0001_One", "0002_Mine", "0003_Three")));
        return { twice: twice.message, other: other.message, told: yield* told };
      }),
    );
    expect(seen.twice).toContain("0001_One and 0001_Other");
    expect(seen.other).toContain("Migration 2 is Mine, but Two ran");
    expect(seen.told).toEqual(["0001_One", "0002_Two"]);
  }),
);

it.live("leaves the database as it was where one fails, and says which", () =>
  Effect.gen(function* () {
    const seen = yield* run(
      Effect.gen(function* () {
        const broken = { ...keysOf("0001_One", "0003_Three"), "0002_Broken": Effect.fail("no") };
        const error = yield* Effect.flip(runMigrations(TABLE, broken));
        const before = yield* told;
        yield* runMigrations(TABLE, keysOf("0001_One", "0002_Broken", "0003_Three"));
        return { message: error.message, before, after: yield* told };
      }),
    );
    expect(seen).toEqual({
      message: "Migration 0002_Broken failed",
      before: [],
      after: ["0001_One", "0002_Broken", "0003_Three"],
    });
  }),
);

it.live("runs each once where two servers start at the same time", () =>
  Effect.gen(function* () {
    const seen = yield* run(
      Effect.gen(function* () {
        const start = runMigrations(TABLE, keysOf("0001_One", "0002_Two", "0003_Three"));
        yield* Effect.all([start, start, start], { concurrency: "unbounded" });
        return yield* told;
      }),
    );
    expect(seen).toEqual(["0001_One", "0002_Two", "0003_Three"]);
  }),
);

it.live("gives way to a server that works on the same tables, which loses nothing of what it does", () =>
  Effect.gen(function* () {
    const seen = yield* run(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`CREATE TABLE piers (name text)`;
        yield* sql`CREATE TABLE boats (name text)`;
        const [hasBegun, goesOn] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()];
        const working = yield* sql
          .withTransaction(
            Effect.gen(function* () {
              yield* sql`INSERT INTO piers (name) VALUES ('North')`;
              yield* Deferred.succeed(hasBegun, undefined);
              yield* Deferred.await(goesOn);
              // The migration has this one by now, and waits for the other.
              yield* sql`INSERT INTO boats (name) VALUES ('Gull')`;
            }),
          )
          .pipe(Effect.forkChild({ startImmediately: true }));
        yield* Deferred.await(hasBegun);
        yield* runMigrations(TABLE, {
          "0001_Two": Effect.gen(function* () {
            yield* sql`ALTER TABLE boats ADD COLUMN length integer`;
            yield* Deferred.succeed(goesOn, undefined);
            yield* sql`ALTER TABLE piers ADD COLUMN length integer`;
          }),
        });
        yield* Fiber.join(working);
        return yield* sql`SELECT p.name AS pier, b.name AS boat, p.length, b.length AS "ofBoat" FROM piers p, boats b`;
      }),
    );
    expect(seen).toEqual([{ pier: "North", boat: "Gull", length: null, ofBoat: null }]);
  }),
);
