// @module-tag database
import { ask } from "@loft/database/Store";
import { atomically } from "@loft/database/statements";
import { DatabaseTest } from "@loft/database/testing/DatabaseTest";
import { together } from "@loft/database/together";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Tracer from "effect/Tracer";
import * as SqlClient from "effect/sql/SqlClient";

const spans: Array<Tracer.NativeSpan> = [];
const counting = Tracer.make({
  span: (options) => {
    const span = new Tracer.NativeSpan(options);
    spans.push(span);
    return span;
  },
});
/** For each statement that was asked meanwhile, whether it is known who asked. */
const askedIn = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    spans.length = 0;
    const answer = yield* effect.pipe(Effect.withSpan("caller"), Effect.withTracer(counting));
    const callers = spans.flatMap(({ attributes, parent }) =>
      attributes.has("db.query.text") ? [Option.isSome(parent)] : [],
    );
    return { answer, callers };
  });

layer(DatabaseTest)("what is asked together", (it) => {
  it.effect("is one statement, and each gets its own rows, in their order", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const numbers = together(
        sql,
        sql`SELECT n, n > ${2} AS "isMore" FROM generate_series(3, 1, -1) n ORDER BY n DESC`,
      );
      const words = together(sql, sql`SELECT ${"tide"}::text AS word, ARRAY['a', 'b'] AS all`);
      const nothing = together(sql, sql`SELECT 1 AS one WHERE false`);
      const { answer, callers } = yield* askedIn(Effect.all([numbers, words, nothing], { concurrency: "unbounded" }));
      expect(answer).toEqual([
        [
          { n: 3, isMore: true },
          { n: 2, isMore: false },
          { n: 1, isMore: false },
        ],
        [{ word: "tide", all: ["a", "b"] }],
        [],
      ]);
      // It counts for one of them, as `turnCost.test.ts` goes by that.
      expect(callers).toEqual([true]);
    }),
  );

  it.effect("fails only for the one that is wrong", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const [right, wrong] = yield* Effect.all(
        [together(sql, sql`SELECT 1 AS one`), Effect.exit(together(sql, sql`SELECT * FROM nowhere`))],
        { concurrency: "unbounded" },
      );
      expect([right, Exit.isFailure(wrong)]).toEqual([[{ one: 1 }], true]);
    }),
  );

  it.effect("sees what its own transaction has written", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`CREATE TABLE tides (height int)`;
      const heights = ask(together(sql, sql`SELECT height FROM tides`));
      const within = yield* atomically(Effect.andThen(Effect.orDie(sql`INSERT INTO tides VALUES (4)`), heights));
      expect(within).toEqual([{ height: 4 }]);
    }),
  );
});
