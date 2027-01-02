import { atomically, query } from "@loft/database/statements";
import { millisOf, rows } from "@loft/database/Store";
import { now, timeOf } from "@loft/database/time";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { AttemptStore } from "./AttemptStore.ts";
import type { Full } from "./AttemptStore.ts";

/** Among the addresses, none of which is called so. */
const ALL = "all";
const asFull = rows(Schema.Struct({ who: Schema.String, fullAt: Schema.Finite }));

export const makeAttemptStore = Effect.fn("makeAttemptStore")(function* () {
  const sql = yield* SqlClient.SqlClient;

  const change = Effect.fn("AttemptStore.change")(
    function* <E>(at: string, who: string, next: (full: Full) => Effect.Effect<Full, E>) {
      yield* query(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`loft: attempts at ${at}`}, 0))`);
      yield* query(sql`DELETE FROM attempts WHERE at = ${at} AND full_at <= ${yield* now}`);

      const found = yield* query(
        asFull(sql`
          SELECT who, ${millisOf(sql, "full_at")} AS "fullAt" FROM attempts
          WHERE at = ${at} AND who IN (${who}, ${ALL})
        `),
      );
      const fullAt = (of: string) => found.find((one) => one.who === of)?.fullAt ?? 0;
      const { own, all } = yield* next({ own: fullAt(who), all: fullAt(ALL) });

      yield* query(sql`
        INSERT INTO attempts (at, who, full_at)
        VALUES (${at}, ${who}, ${timeOf(own)}), (${at}, ${ALL}, ${timeOf(all)})
        ON CONFLICT (at, who) DO UPDATE SET full_at = excluded.full_at
      `);
    },
    atomically,
    Effect.provideService(SqlClient.SqlClient, sql),
  );

  const forget = Effect.fn("AttemptStore.forget")(function* (at: string, who: string) {
    yield* query(sql`DELETE FROM attempts WHERE at = ${at} AND who = ${who}`);
  });

  return AttemptStore.of({ change, forget });
});

export const AttemptStoreLive = Layer.effect(AttemptStore, makeAttemptStore());
