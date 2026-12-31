// @module-tag database
import { DatabaseTest } from "@loft/database/testing/DatabaseTest";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import type { UsageLimit } from "../src/contract/Limits.ts";
import { LimitStore, LimitStoreLive } from "../src/server/LimitStore.ts";
import { migrations } from "../src/server/migrations.ts";

const HOUR = 3_600_000;
const Tables = Layer.effectDiscard(
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`CREATE TABLE threads (id uuid PRIMARY KEY)`;
    yield* sql`CREATE SCHEMA plugin_usage`;
    yield* migrations["0001_Tables"];
  }),
);
const Store = LimitStoreLive.pipe(Layer.provideMerge(Tables), Layer.provideMerge(DatabaseTest));

const limit = (more: Partial<UsageLimit> = {}): UsageLimit => ({
  account: null,
  pool: null,
  models: null,
  window: 5 * HOUR,
  used: 0.25,
  until: 100 * HOUR,
  isReached: false,
  ...more,
});
const WEEK = { window: 168 * HOUR, used: 0.5 };
const of = Effect.fnUntraced(function* (provider: string) {
  return (yield* (yield* LimitStore).all).filter((one) => one.provider === provider);
});

layer(Store)("the limits that were heard", (it) => {
  it.effect("are those that were said last, with when that was", () =>
    Effect.gen(function* () {
      const { keep } = yield* LimitStore;
      yield* TestClock.setTime(HOUR);
      yield* keep("pier", [limit(), limit({ ...WEEK, pool: "Opus", models: ["opus"] })], "all");
      yield* TestClock.setTime(2 * HOUR);
      yield* keep("pier", [limit({ used: 0.75 })], "some");
      expect(yield* of("pier")).toMatchObject([
        { pool: null, window: 5 * HOUR, used: 0.75, until: 100 * HOUR, heardAt: 2 * HOUR },
        { pool: "Opus", models: ["opus"], window: 168 * HOUR, used: 0.5, heardAt: HOUR },
      ]);
    }),
  );

  it.effect("go once a provider that was asked has them no more, and those of others stay", () =>
    Effect.gen(function* () {
      const { keep } = yield* LimitStore;
      yield* keep("boat", [limit(), limit(WEEK)], "all");
      yield* keep("raft", [limit()], "all");
      yield* keep("boat", [limit(WEEK)], "all");
      expect((yield* of("boat")).map(({ window }) => window)).toEqual([168 * HOUR]);
      yield* keep("boat", [], "all");
      expect([(yield* of("boat")).length, (yield* of("raft")).length]).toEqual([0, 1]);
    }),
  );

  it.effect("keep how much is used while a window goes on of which only that is said, and not in the next one", () =>
    Effect.gen(function* () {
      const { keep } = yield* LimitStore;
      yield* TestClock.setTime(3 * HOUR);
      yield* keep("buoy", [limit()], "all");
      yield* TestClock.setTime(4 * HOUR);
      // The same end, told to the second.
      yield* keep("buoy", [limit({ used: null, until: 100 * HOUR + 400, isReached: true })], "some");
      expect(yield* of("buoy")).toMatchObject([{ used: 0.25, isReached: true, heardAt: 3 * HOUR }]);
      yield* keep("buoy", [limit({ used: null, until: 105 * HOUR })], "some");
      expect(yield* of("buoy")).toMatchObject([{ used: null, isReached: false, heardAt: 4 * HOUR }]);
    }),
  );

  it.effect("are as old as whoever tells of them says", () =>
    Effect.gen(function* () {
      const { keep } = yield* LimitStore;
      yield* TestClock.setTime(9 * HOUR);
      yield* keep("weir", [limit({ heardAt: 2 * HOUR }), limit(WEEK)], "all");
      expect((yield* of("weir")).map(({ heardAt }) => heardAt)).toEqual([2 * HOUR, 9 * HOUR]);
    }),
  );

  it.effect("tell accounts apart, and whose one is", () =>
    Effect.gen(function* () {
      const { accountOf, keep } = yield* LimitStore;
      yield* keep("gate", [limit({ account: "tara@example.com" }), limit({ account: "jo@example.com" })], "all");
      const all = yield* of("gate");
      expect(all.map(({ account }) => account)).toEqual(["jo@example.com", "tara@example.com"]);
      expect(yield* accountOf(all[0]?.id ?? "")).toBe("jo@example.com");
      expect(yield* accountOf("no such one")).toBeUndefined();
    }),
  );
});
