import { rows, uuid } from "@loft/database/Store";
import { now } from "@loft/database/time";
import { together } from "@loft/database/together";
import { setZones, zonesOf } from "@loft/database/zones";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import { S3Connection } from "../Connection.ts";
import type { BucketId, ConnectionId, OpenBucket } from "../Connection.ts";
import { ConnectionStore } from "./ConnectionStore.ts";

const asConnections = rows(S3Connection);

const ZONED = {
  table: "plugin_s3.connections",
  id: "id",
  named: "plugin_s3.connection_zones",
  whose: "connection_id",
};

export const makeConnectionStore = Effect.fn("makeConnectionStore")(function* () {
  const sql = yield* SqlClient.SqlClient;

  // Asked for each message, with what other plugins have.
  const all = asConnections(
    together(
      sql,
      sql`
    SELECT id::text, name, endpoint, region, credential, has_all AS "hasAll", except_buckets AS "except",
      ${zonesOf(sql, ZONED, "c")} AS zones,
      (
        SELECT coalesce(jsonb_agg(jsonb_build_object(
          'id', b.id, 'name', b.name, 'bucket', b.bucket, 'prefix', b.prefix, 'credential', b.credential,
          'about', b.about
        ) ORDER BY lower(b.name)), '[]') FROM plugin_s3.buckets b WHERE b.connection_id = c.id
      ) AS buckets
    FROM plugin_s3.connections c ORDER BY lower(name)
  `,
    ),
  );

  const put = Effect.fn("ConnectionStore.put")(function* (connection: Omit<S3Connection, "buckets">) {
    const { id, name, endpoint, region, credential, hasAll, except, zones } = connection;
    yield* sql`
      INSERT INTO plugin_s3.connections (id, name, endpoint, region, credential, has_all, except_buckets, created_at)
      VALUES (${id}, ${name}, ${endpoint}, ${region}, ${credential}, ${hasAll}, ${except}::text[], ${yield* now})
      ON CONFLICT (id) DO UPDATE SET name = excluded.name, endpoint = excluded.endpoint, region = excluded.region,
        credential = excluded.credential, has_all = excluded.has_all, except_buckets = excluded.except_buckets
    `;
    yield* Effect.provideService(Effect.orDie(setZones(ZONED, id, zones)), SqlClient.SqlClient, sql);
  }, sql.withTransaction);

  const remove = Effect.fn("ConnectionStore.remove")(function* (id: ConnectionId) {
    yield* sql`DELETE FROM plugin_s3.connections WHERE id = ${uuid(id)}`;
  });

  const putBucket = Effect.fn("ConnectionStore.putBucket")(function* (connectionId: ConnectionId, open: OpenBucket) {
    const { id, name, bucket, prefix, credential, about } = open;
    yield* sql`
      INSERT INTO plugin_s3.buckets (id, connection_id, name, bucket, prefix, credential, about, created_at)
      VALUES (${id}, ${connectionId}, ${name}, ${bucket}, ${prefix}, ${credential}, ${about}, ${yield* now})
      ON CONFLICT (id) DO UPDATE SET name = excluded.name, bucket = excluded.bucket, prefix = excluded.prefix,
        credential = excluded.credential, about = excluded.about
    `;
  });

  const removeBucket = Effect.fn("ConnectionStore.removeBucket")(function* (id: BucketId) {
    yield* sql`DELETE FROM plugin_s3.buckets WHERE id = ${uuid(id)}`;
  });

  return ConnectionStore.of({ all, put, remove, putBucket, removeBucket });
});

export const ConnectionStoreLive = Layer.effect(ConnectionStore, makeConnectionStore());
