import { rows, uuid } from "@loft/database/Store";
import { now } from "@loft/database/time";
import { inserted } from "@loft/database/statements";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { SentId, SentStore } from "./SentStore.ts";

const asIds = rows(Schema.Struct({ id: SentId }));
const asTimes = rows(Schema.Struct({ ts: Schema.String, isOnItsWay: Schema.Boolean }));

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  return SentStore.of({
    begin: ({ teamId, channel }) =>
      Effect.flatMap(now, (time) =>
        Effect.map(
          sql`
            INSERT INTO plugin_slack.sent (team_id, channel, begun_at) VALUES (${teamId}, ${channel}, ${time})
            RETURNING id::text
          `.pipe(asIds, inserted),
          ({ id }) => id,
        ),
      ),
    done: Effect.fn("SentStore.done")(function* (id, ts) {
      yield* sql`UPDATE plugin_slack.sent SET ts = ${ts} WHERE id = ${uuid(id)}`;
    }),
    forget: Effect.fn("SentStore.forget")(function* (id) {
      yield* sql`DELETE FROM plugin_slack.sent WHERE id = ${uuid(id)}`;
    }),
    among: ({ teamId, channel }, times) =>
      Effect.flatMap(now, (time) =>
        Effect.map(
          asTimes(sql`
            SELECT one.ts, s.ts IS NULL AND s.begun_at > ${time} - interval '1 minute' AS "isOnItsWay"
            FROM unnest(${times}::text[]) one(ts) JOIN plugin_slack.sent s
              ON s.team_id = ${teamId} AND s.channel = ${channel} AND (
                s.ts = one.ts OR s.ts IS NULL AND to_timestamp(one.ts::float8)
                  BETWEEN s.begun_at - interval '1 minute' AND s.begun_at + interval '1 minute'
              )
          `),
          (all) => {
            const { onItsWay = [], sent = [] } = Object.groupBy(all, (one) => (one.isOnItsWay ? "onItsWay" : "sent"));
            return { sent: new Set(sent.map(({ ts }) => ts)), onItsWay: new Set(onItsWay.map(({ ts }) => ts)) };
          },
        ),
      ),
  });
});

export const SentStoreLive = Layer.effect(SentStore, make);
