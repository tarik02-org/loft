import { rows, uuid } from "@loft/database/Store";
import { now } from "@loft/database/time";
import { together } from "@loft/database/together";
import { setZones, zonesOf } from "@loft/database/zones";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import { Cluster } from "../Cluster.ts";
import type { ClusterId } from "../Cluster.ts";
import { ClusterStore } from "./ClusterStore.ts";

const asClusters = rows(Cluster);

const ZONED = {
  table: "plugin_kubernetes.clusters",
  id: "id",
  named: "plugin_kubernetes.cluster_zones",
  whose: "cluster_id",
};

export const makeClusterStore = Effect.fn("makeClusterStore")(function* () {
  const sql = yield* SqlClient.SqlClient;

  // Asked for each message, with what other plugins have.
  const all = asClusters(
    together(
      sql,
      sql`
        SELECT id::text, name, address, ca, server_name AS "serverName", way, credential, about,
          ${zonesOf(sql, ZONED, "c")} AS zones
        FROM plugin_kubernetes.clusters c ORDER BY lower(name)
      `,
    ),
  );

  const put = Effect.fn("ClusterStore.put")(function* (cluster: Cluster) {
    const { id, name, address, ca, serverName, way, credential, about, zones } = cluster;
    yield* sql`
      INSERT INTO plugin_kubernetes.clusters
        (id, name, address, ca, server_name, way, credential, about, created_at)
      VALUES (${id}, ${name}, ${address}, ${ca}, ${serverName}, ${way}, ${credential}, ${about}, ${yield* now})
      ON CONFLICT (id) DO UPDATE SET name = excluded.name, address = excluded.address, ca = excluded.ca,
        server_name = excluded.server_name, way = excluded.way, credential = excluded.credential,
        about = excluded.about
    `;
    yield* Effect.provideService(Effect.orDie(setZones(ZONED, id, zones)), SqlClient.SqlClient, sql);
  }, sql.withTransaction);

  const remove = Effect.fn("ClusterStore.remove")(function* (id: ClusterId) {
    yield* sql`DELETE FROM plugin_kubernetes.clusters WHERE id = ${uuid(id)}`;
  });

  return ClusterStore.of({ all, put, remove });
});

export const ClusterStoreLive = Layer.effect(ClusterStore, makeClusterStore());
