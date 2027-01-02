// @module-tag database
import { DatabaseTest } from "@loft/database/testing/DatabaseTest";
import { ModelId } from "@loft/domain/Model";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Latch from "effect/Latch";
import * as Layer from "effect/Layer";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import type { UsageLimit } from "../src/contract/Limits.ts";
import { makeBalancing } from "../src/server/balancing.ts";
import { LimitStore, LimitStoreLive } from "../src/server/LimitStore.ts";
import { migrations } from "../src/server/migrations.ts";

const HOUR = 3_600_000;
const START = 100 * HOUR;
const Tables = Layer.effectDiscard(
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`CREATE TABLE threads (id uuid PRIMARY KEY)`;
    yield* sql`CREATE SCHEMA plugin_usage`;
    yield* migrations["0001_Tables"];
    yield* migrations["0002_Starts"];
  }),
);
const Store = LimitStoreLive.pipe(
  Layer.provideMerge(Tables),
  Layer.provideMerge(DatabaseTest),
  Layer.merge(SecureRandom.layerWebCrypto),
);

const limit = (used: number, more: Partial<UsageLimit> = {}): UsageLimit => ({
  account: null,
  pool: null,
  models: null,
  window: 5 * HOUR,
  used,
  until: START + 100 * HOUR,
  isReached: false,
  ...more,
});
/** How often each was taken. */
const counted = (taken: ReadonlyArray<number | undefined>) =>
  [0, 1].map((n) => taken.filter((one) => one === n).length);

layer(Store)("who balances by what is left", (it) => {
  it.effect("does not send all that starts at once to the same model, on one server or several", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(START);
      const { keep } = yield* LimitStore;
      const models = [ModelId.make("pier/one"), ModelId.make("quay/one")];
      yield* keep("pier", [limit(0.1, { account: "tara" }), limit(0.95, { account: "jo" })], "all");
      yield* keep("quay", [limit(0.3)], "all");
      const sql = yield* SqlClient.SqlClient;
      const [here, there] = [yield* makeBalancing(), yield* makeBalancing()];

      // Each is a part of what starts its thread, which is not done yet as the others begin.
      const all = yield* Latch.make();
      let begun = 0;
      const starting = here(models).pipe(
        Effect.tap(() => ((begun += 1) === 6 ? all.open : all.await)),
        sql.withTransaction,
      );
      const first = yield* Effect.all(
        Array.from({ length: 6 }, () => starting),
        { concurrency: "unbounded" },
      );
      expect(counted(first)).toEqual([4, 2]);
      yield* TestClock.adjust("1 second");
      // Without these the other server would take the first one twice.
      expect([yield* there(models), yield* there(models)]).toEqual([0, 1]);

      yield* TestClock.adjust("11 minutes");
      expect(yield* here(models)).toBe(0);
    }),
  );

  it.effect("takes turns with what nobody has told of, and forgets what was started long ago", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* TestClock.setTime(START + 48 * HOUR);
      const pick = yield* makeBalancing();
      const models = [ModelId.make("weir/one"), ModelId.make("lock/one")];
      const taken = yield* Effect.all(Array.from({ length: 5 }, () => pick(models)));
      expect(taken).toEqual([0, 1, 0, 1, 0]);
      expect(yield* sql`SELECT model FROM plugin_usage.starts WHERE model LIKE 'pier/%'`).toEqual([]);
    }),
  );
});
