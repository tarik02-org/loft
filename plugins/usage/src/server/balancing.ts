import { atomically, query } from "@loft/database/statements";
import { millisOf, rows } from "@loft/database/Store";
import { timeOf } from "@loft/database/time";
import { ModelId } from "@loft/domain/Model";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as SqlClient from "effect/sql/SqlClient";

import { LimitStore } from "./LimitStore.ts";
import { JUST_STARTED, mostLeft } from "./mostLeft.ts";
import type { Starts } from "./mostLeft.ts";

/** Who has waited the longest for its turn is known for so long. */
const KEPT = Duration.toMillis("1 day");
/** In milliseconds: the database tells no less apart. */
const A_MOMENT = 0.001;

interface Start {
  readonly model: ModelId;
  readonly at: number;
}
const asStarts = rows(Schema.Struct({ model: ModelId, at: Schema.Finite }));

const startsOf = (all: ReadonlyArray<Start>, now: number): ReadonlyArray<Starts> =>
  [...Map.groupBy(all, ({ model }) => model)].map(([model, own]) => ({
    model,
    count: own.filter(({ at }) => now - at < JUST_STARTED).length,
    lastAt: Math.max(...own.map(({ at }) => at)),
  }));

/** Chooses the model with the most left. Nobody is asked anything. */
export const makeBalancing = Effect.fn("makeBalancing")(function* () {
  const store = yield* LimitStore;
  const sql = yield* SqlClient.SqlClient;
  const server = yield* (yield* SecureRandom.SecureRandom).uuidV4();
  /**
   * Those of this server. A thread is started in a transaction, so the next start doesn't find it in the table yet, and
   * waiting for that would hold up each of them. Starts of other servers are seen once they are there.
   */
  let own: ReadonlyArray<Start> = [];

  return Effect.fn("Balancing.pick")(function* (models: ReadonlyArray<ModelId>) {
    const now = yield* Clock.currentTimeMillis;
    const limits = yield* store.all;
    const others = yield* sql`
      SELECT model, ${millisOf(sql, "at")} AS at FROM plugin_usage.starts
      WHERE server <> ${server} AND at > ${timeOf(now - KEPT)}
    `.pipe(asStarts, query);

    // From here to where it is kept nothing waits, so that two starts at once see each other.
    own = own.filter(({ at }) => now - at < KEPT);
    const index = mostLeft(
      models,
      (provider) => [
        ...Map.groupBy(
          limits.filter((one) => one.provider === provider),
          ({ account }) => account,
        ).values(),
      ],
      startsOf([...own, ...others], now),
      now,
    );
    const model = index === undefined ? undefined : models[index];
    if (model === undefined) {
      return undefined;
    }
    // Later than the one before, or those of one moment would all be for the same.
    const at = Math.max(now, (own.at(-1)?.at ?? 0) + A_MOMENT);
    own = [...own, { model, at }];

    yield* Effect.gen(function* () {
      yield* sql`
        DELETE FROM plugin_usage.starts WHERE id IN (
          SELECT id FROM plugin_usage.starts WHERE at <= ${timeOf(now - KEPT)} FOR UPDATE SKIP LOCKED
        )
      `;
      yield* sql`INSERT INTO plugin_usage.starts (server, model, at) VALUES (${server}, ${model}, ${timeOf(at)})`;
    }).pipe(atomically, Effect.provideService(SqlClient.SqlClient, sql));
    return index;
  });
});
