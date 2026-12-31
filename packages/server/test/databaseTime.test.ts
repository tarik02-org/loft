// @module-tag database
import { DatabaseTest } from "@loft/database/testing/DatabaseTest";
import { millisOf, rows } from "@loft/database/Store";
import { now, timeOf } from "@loft/database/time";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

/** Not far: on its way there a clock goes through all timers, also those of the connections to the database. */
const START = 5 * 3_600_000;
const asNames = rows(Schema.Struct({ name: Schema.String }));
const asTimes = rows(Schema.Struct({ at: Schema.Finite }));

layer(DatabaseTest)("the time that a statement gets", (it) => {
  it.effect("has rows of one millisecond in the order in which they came", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* TestClock.setTime(START);
      yield* sql`CREATE TABLE boats (name text, came_at timestamptz)`;
      const names = Array.from({ length: 50 }, (_, at) => `Boat ${at}`);
      for (const name of names) {
        yield* sql`INSERT INTO boats VALUES (${name}, ${yield* now})`;
      }
      // The newest first, as rows of the same time would come as they were written.
      const came = yield* sql`SELECT name FROM boats ORDER BY came_at DESC`.pipe(asNames);
      expect(came.map(({ name }) => name)).toEqual(names.toReversed());
      const times = yield* sql`SELECT DISTINCT ${millisOf(sql, "came_at")} AS at FROM boats`.pipe(asTimes);
      expect(times).toEqual([{ at: START }]);
    }),
  );

  it.effect("goes back with a clock that is set back, and on with one that goes on", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const read = Effect.gen(function* () {
        const [row] = yield* sql`SELECT ${millisOf(sql, yield* now)} AS at`.pipe(asTimes);
        return row?.at;
      });
      yield* TestClock.setTime(START);
      expect(yield* read).toBe(START);
      yield* TestClock.setTime(START - 3_600_000);
      expect(yield* read).toBe(START - 3_600_000);
      yield* TestClock.adjust("1 minute");
      expect(yield* read).toBe(START - 3_540_000);
    }),
  );

  it.effect("can be reckoned with, as a time that the app has can", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* TestClock.setTime(START);
      const [row] = yield* sql`
        SELECT ${millisOf(sql, sql`${yield* now} + interval '1 hour'`)} AS at
        WHERE ${timeOf(START - 1)} < ${yield* now} AND ${timeOf(null)} IS NULL
      `.pipe(asTimes);
      expect(row?.at).toBe(START + 3_600_000);
    }),
  );
});
