import { apart, rows } from "@loft/database/Store";
import { now } from "@loft/database/time";
import { Happening } from "@loft/domain/Thread";
import type { ThreadId } from "@loft/domain/Thread";
import type { SubscriptionId } from "@loft/domain/Subscription";
import * as Effect from "effect/Effect";
import { flow } from "effect/Function";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import { jsonOfMark } from "../history/Mark.ts";
import { HappeningStore, Untold, Waiting } from "./HappeningStore.ts";
import type { AddHappening } from "./HappeningStore.ts";

const asUntold = rows(Untold);
const untoldApart = apart(Untold, "key");
const asWaiting = rows(Waiting);
const asCounts = rows(Schema.Struct({ count: Schema.Int }));
const asDropped = rows(Schema.Struct({ happening: Schema.NullOr(Schema.String) }));
/** Without a look at the rest, which may not be as it is now. */
const isEvent = flow(
  Schema.decodeUnknownOption(Schema.fromJsonString(Schema.TaggedStruct("Event", {}))),
  Option.isSome,
);
const encodeHappening = Schema.encodeEffect(Schema.fromJsonString(Happening));

const count = (statement: Statement.Statement<object>) => Effect.map(asCounts(statement), ([row]) => row?.count ?? 0);

export const makeHappeningStore = Effect.fn("makeHappeningStore")(function* () {
  const sql = yield* SqlClient.SqlClient;

  // `seq` alone would be the text that is selected, of which 10 comes before 9.
  const untold = (condition: Statement.Fragment) =>
    sql`
      SELECT key, seq::text, subscription_id::text AS "subscriptionId", same, happening,
        (SELECT s.note FROM subscriptions s WHERE s.id = w.subscription_id) AS note,
        coalesce(length(happening), 0) AS length, ceiling
      FROM thread_wakes w WHERE told_at IS NULL AND ${condition} ORDER BY w.seq
    `;

  const all = Effect.all({
    untold: untold(sql`true`).pipe(asUntold),
    told: count(sql`SELECT count(*)::int AS count FROM thread_wakes WHERE told_at IS NOT NULL`),
  });

  const add = Effect.fn("HappeningStore.add")(function* ({
    threadId,
    key,
    same,
    happening,
    subscriptionId,
    isTold,
    ceiling,
  }: AddHappening) {
    const time = yield* now;
    const json = happening === null ? null : yield* Effect.orDie(encodeHappening(happening));
    const added = yield* sql`
      INSERT INTO thread_wakes (thread_id, key, subscription_id, same, happening, ceiling, told_at, created_at) VALUES (
        ${threadId}, ${key}, ${subscriptionId}, ${same}, ${json}, ${yield* jsonOfMark(ceiling)}::text::jsonb, CASE WHEN ${isTold}::boolean OR EXISTS (
          SELECT 1 FROM thread_wakes WHERE thread_id = ${threadId} AND same = ${same} AND told_at IS NOT NULL
        ) THEN ${time} END, ${time}
      ) ON CONFLICT DO NOTHING RETURNING key
    `;
    return added.length > 0;
  });

  const has = Effect.fn("HappeningStore.has")(function* (id: ThreadId, key: string) {
    return (yield* sql`SELECT 1 FROM thread_wakes WHERE thread_id = ${id} AND key = ${key}`).length > 0;
  });

  const hasUntold = Effect.fn("HappeningStore.hasUntold")(function* (id: SubscriptionId, keyStart: string) {
    const found = yield* sql`
      SELECT 1 FROM thread_wakes WHERE subscription_id = ${id} AND told_at IS NULL AND starts_with(key, ${keyStart})
      LIMIT 1
    `;
    return found.length > 0;
  });

  const drop = Effect.fn("HappeningStore.drop")((id: SubscriptionId) =>
    sql`
      DELETE FROM thread_wakes WHERE subscription_id = ${id} AND told_at IS NULL
      RETURNING happening
    `.pipe(
      asDropped,
      Effect.map((dropped) => dropped.filter(({ happening }) => isEvent(happening)).length),
    ),
  );

  const takeUntold = Effect.fn("HappeningStore.takeUntold")(function* (id: ThreadId, keyStart: string) {
    const found = yield* untold(sql`thread_id = ${id} AND starts_with(key, ${keyStart})`).pipe(untoldApart);
    if (found.fitting.length > 0) {
      yield* sql`
        UPDATE thread_wakes SET told_at = ${yield* now}, happening = ''
        WHERE thread_id = ${id} AND key = ANY(${found.fitting.map(({ key }) => key)})
      `;
    }
    return found.fitting.flatMap(({ happening }) => (happening === null ? [] : [happening]));
  });

  const waiting = Effect.flatMap(now, (time) =>
    sql`
      SELECT thread_id::text AS "threadId",
        (extract(epoch FROM ${time} - min(created_at)) * 1000)::float8 AS first,
        (extract(epoch FROM ${time} - max(created_at)) * 1000)::float8 AS last, false AS "isMessage",
        bool_and(subscription_id IS NOT NULL OR happening IS NULL) AS "isNews"
      FROM thread_wakes WHERE told_at IS NULL AND NOT held GROUP BY thread_id
      UNION ALL
      SELECT DISTINCT thread_id::text, 0::float8, 0::float8, true, false
      FROM thread_inbox WHERE delivered_at IS NULL AND throttled AND NOT held AND message->>'wake' IS DISTINCT FROM 'false'
    `.pipe(asWaiting),
  );

  const untoldInStore = Effect.fn("HappeningStore.untold")((id: ThreadId) =>
    untold(sql`thread_id = ${id} AND NOT held`).pipe(untoldApart),
  );

  const setAside = Effect.fn("HappeningStore.setAside")(function* (id: ThreadId, keys: ReadonlyArray<string>) {
    yield* sql`UPDATE thread_wakes SET held = true WHERE thread_id = ${id} AND key = ANY(${keys})`;
  });

  const setTold = Effect.fn("HappeningStore.setTold")(function* (id: ThreadId, keys: ReadonlyArray<string>) {
    // The key is all it takes not to tell it again.
    yield* sql`
      UPDATE thread_wakes SET told_at = ${yield* now}, happening = '' WHERE thread_id = ${id} AND key = ANY(${keys})
    `;
  });

  return HappeningStore.of({
    all,
    add,
    has,
    hasUntold,
    drop,
    takeUntold,
    waiting,
    untold: untoldInStore,
    setAside,
    setTold,
  });
});

export const HappeningStoreLive = Layer.effect(HappeningStore, makeHappeningStore());
