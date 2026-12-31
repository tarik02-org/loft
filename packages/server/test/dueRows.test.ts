// @module-tag database
import { makeDueRows } from "@loft/database/dueRows";
import { DatabaseTest } from "@loft/database/testing/DatabaseTest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { rows } from "@loft/database/Store";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import { expect, it } from "@effect/vitest";

const asNames = rows(Schema.Struct({ name: Schema.String }));
const asTimes = rows(Schema.Struct({ at: Schema.NullOr(Schema.Finite) }));

/** Bells, each with the time it rings at next, ten seconds after the last. One that is cracked breaks. */
const makeBells = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const ring = Effect.fnUntraced(function* (name: string, now: number) {
    const [bell] = yield* sql`SELECT at FROM bells WHERE name = ${name} AND at <= ${now} FOR UPDATE SKIP LOCKED`.pipe(
      asTimes,
    );
    if (bell === undefined) {
      return undefined;
    }
    yield* sql`INSERT INTO rung (name, at) VALUES (${name}, ${bell.at})`;
    yield* sql`UPDATE bells SET at = at + 10000 WHERE name = ${name}`;
    return name === "cracked" ? yield* Effect.die(new Error("It broke")) : name;
  });
  return yield* makeDueRows({
    due: (now) =>
      Effect.map(asNames(sql`SELECT name FROM bells WHERE at <= ${now} ORDER BY at, name`), (all) =>
        all.map(({ name }) => name),
      ),
    nextAfter: (time) =>
      Effect.map(
        asTimes(sql`SELECT min(at)::float8 AS at FROM bells WHERE at > ${time}`),
        ([first]) => first?.at ?? undefined,
      ),
    run: ring,
    passOver: (name) => Effect.asVoid(sql`UPDATE bells SET at = at + 60000 WHERE name = ${name}`),
    broken: { message: "A bell broke", fieldsOf: (name) => ({ name }) },
  });
});

const withBells = <A, E>(
  bells: Readonly<Record<string, number>>,
  effect: Effect.Effect<A, E, SqlClient.SqlClient | TestClock.TestClock>,
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`CREATE TABLE bells (name text PRIMARY KEY, at float8 NOT NULL)`;
    yield* sql`CREATE TABLE rung (n serial, name text NOT NULL, at float8 NOT NULL)`;
    yield* Effect.forEach(
      Object.entries(bells),
      ([name, at]) => sql`INSERT INTO bells (name, at) VALUES (${name}, ${at})`,
    );
    return yield* effect;
  }).pipe(Effect.provide([Layer.fresh(DatabaseTest), TestClock.layer()]), Effect.scoped);

const rung = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  return (yield* asNames(sql`SELECT name FROM rung ORDER BY n`)).map(({ name }) => name);
});

it.live("does each once at its time, with two servers that look at once, and says when the next is", () =>
  Effect.gen(function* () {
    const seen = yield* withBells(
      { late: 9000, early: 1000, noon: 2000 },
      Effect.gen(function* () {
        const [one, other] = [yield* makeBells, yield* makeBells];
        yield* TestClock.setTime(5000);
        const looked = yield* Effect.all([one.look(() => Effect.void), other.look(() => Effect.void)], {
          concurrency: 2,
        });
        const again = yield* one.look(() => Effect.void);
        return { done: looked.flatMap(({ done }) => done).toSorted(), rung: (yield* rung).toSorted(), again };
      }),
    );
    expect(seen).toEqual({ done: ["early", "noon"], rung: ["early", "noon"], again: { done: [], next: 9000 } });
  }),
);

it.live("undoes what broke, passes it over, and goes on with the others", () =>
  Effect.gen(function* () {
    const seen = yield* withBells(
      { cracked: 1000, whole: 2000 },
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const { look } = yield* makeBells;
        const stored: Array<ReadonlyArray<string>> = [];
        yield* TestClock.setTime(5000);
        const { done, next } = yield* look(() =>
          Effect.map(Effect.orDie(Effect.provideService(rung, SqlClient.SqlClient, sql)), (names) => {
            stored.push(names);
          }),
        );
        return { done, next, stored, rung: yield* rung };
      }),
    );
    // Nothing is left of the broken one, and the other is stored before anybody hears of it.
    expect(seen).toEqual({ done: ["whole"], next: 12_000, stored: [["whole"]], rung: ["whole"] });
  }),
);
