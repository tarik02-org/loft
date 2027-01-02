import { millisOf, rows, uuid, uuids } from "@loft/database/Store";
import { timeOf } from "@loft/database/time";
import { together } from "@loft/database/together";
import type { ThreadId } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import { Watch } from "../Watch.ts";
import type { NewWatch, WatchId } from "../Watch.ts";
import { WatchStore } from "./WatchStore.ts";

const asWatches = rows(Watch);

export const makeWatchStore = Effect.fn("makeWatchStore")(function* () {
  const sql = yield* SqlClient.SqlClient;

  // Asked for each message, with what other plugins have.
  const list = (threads?: ReadonlyArray<ThreadId>) =>
    asWatches(
      together(
        sql,
        sql`
          SELECT id::text, thread_id::text AS "threadId", cluster_id::text AS "clusterId", api_group AS "group", kind,
            namespace, name, watch_for AS "on", note, told, told_count AS count, problem,
            ${millisOf(sql, "created_at")} AS since
          FROM plugin_kubernetes.watches
          WHERE ${threads === undefined ? sql`true` : sql`thread_id = ANY(${uuids(threads)}::uuid[])`}
          ORDER BY created_at
        `,
      ),
    );

  const put = Effect.fn("WatchStore.put")(function* (watch: NewWatch) {
    const { id, threadId, clusterId, group, kind, namespace, name, on, note, told, since } = watch;
    yield* sql`
      INSERT INTO plugin_kubernetes.watches
        (id, thread_id, cluster_id, api_group, kind, namespace, name, watch_for, note, told, created_at)
      VALUES (${id}, ${threadId}, ${clusterId}, ${group}, ${kind}, ${namespace}, ${name}, ${on}, ${note}, ${told},
        ${timeOf(since)})
      ON CONFLICT (thread_id, cluster_id, api_group, kind, namespace, name) DO UPDATE SET id = excluded.id,
        watch_for = excluded.watch_for, note = excluded.note, told = excluded.told, told_count = 0, problem = NULL,
        created_at = excluded.created_at
    `;
  });

  const failed = Effect.fn("WatchStore.failed")(function* (id: WatchId, count: number) {
    yield* sql`
      UPDATE plugin_kubernetes.watches SET told = 'failed', told_count = told_count + 1
      WHERE id = ${uuid(id)} AND told_count = ${count}
    `;
  });

  const recovered = Effect.fn("WatchStore.recovered")(function* (id: WatchId) {
    yield* sql`UPDATE plugin_kubernetes.watches SET told = 'ready' WHERE id = ${uuid(id)}`;
  });

  const trouble = Effect.fn("WatchStore.trouble")(function* (ids: ReadonlyArray<WatchId>, problem: string | null) {
    yield* sql`
      UPDATE plugin_kubernetes.watches SET problem = ${problem}
      WHERE id = ANY(${uuids(ids)}::uuid[]) AND problem IS DISTINCT FROM ${problem}::text
    `;
  });

  const remove = Effect.fn("WatchStore.remove")(function* (id: WatchId) {
    yield* sql`DELETE FROM plugin_kubernetes.watches WHERE id = ${uuid(id)}`;
  });

  return WatchStore.of({ list, put, failed, recovered, trouble, remove });
});

export const WatchStoreLive = Layer.effect(WatchStore, makeWatchStore());
