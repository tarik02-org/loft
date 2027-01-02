import { rows, uuid } from "@loft/database/Store";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { BrowserId } from "../Browser.ts";
import { Proxy } from "../Way.ts";
import type { ProxyId, WayId } from "../Way.ts";
import { KeptWay, WayStore } from "./WayStore.ts";
import { setZones, zonesOf } from "@loft/database/zones";

const asProxies = rows(Proxy);
const asWays = rows(KeptWay);
const ZONED = {
  table: "plugin_aperture.proxies",
  id: "id",
  named: "plugin_aperture.proxy_zones",
  whose: "proxy_id",
};
const asIds = rows(Schema.Struct({ id: BrowserId }));

export const makeWayStore = Effect.fn("makeWayStore")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const provideSql = Effect.provideService(SqlClient.SqlClient, sql);

  const proxies = asProxies(sql`
    SELECT id::text, name, address, credential,
      ${zonesOf(sql, ZONED, "p")} AS zones
    FROM plugin_aperture.proxies p ORDER BY name
  `);

  const put = Effect.fn("WayStore.put")(function* ({ id, name, address, credential, zones }: Proxy) {
    yield* sql`
      INSERT INTO plugin_aperture.proxies (id, name, address, credential)
      VALUES (${id}, ${name}, ${address}, ${credential})
      ON CONFLICT (id) DO UPDATE SET name = excluded.name, address = excluded.address, credential = excluded.credential
    `;
    yield* provideSql(Effect.orDie(setZones(ZONED, id, zones)));
  }, sql.withTransaction);

  const remove = Effect.fn("WayStore.remove")(function* (id: ProxyId) {
    yield* sql`DELETE FROM plugin_aperture.proxies WHERE id = ${uuid(id)}`;
  });

  const ofBrowser = Effect.fn("WayStore.ofBrowser")((id: BrowserId) =>
    asWays(sql`SELECT site, way FROM plugin_aperture.browser_ways WHERE browser_id = ${uuid(id)} ORDER BY site`),
  );

  const say = Effect.fn("WayStore.say")(function* (id: BrowserId, site: string, way: WayId | null) {
    yield* way === null
      ? sql`DELETE FROM plugin_aperture.browser_ways WHERE browser_id = ${uuid(id)} AND site = ${site}`
      : sql`
          INSERT INTO plugin_aperture.browser_ways (browser_id, site, way) VALUES (${uuid(id)}, ${site}, ${way})
          ON CONFLICT (browser_id, site) DO UPDATE SET way = excluded.way
        `;
  });

  const browsersWith = Effect.fn("WayStore.browsersWith")((way: WayId) =>
    Effect.map(
      asIds(sql`SELECT DISTINCT browser_id::text AS id FROM plugin_aperture.browser_ways WHERE way = ${way}`),
      (all) => all.map(({ id }) => id),
    ),
  );

  return WayStore.of({ proxies, put, remove, ofBrowser, say, browsersWith });
});

export const WayStoreLive = Layer.effect(WayStore, makeWayStore());
