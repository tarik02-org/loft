import { makeFitting, millisOf, rows, uuid } from "@loft/database/Store";
import { timeOf } from "@loft/database/time";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import { PortalStore, StoredPortal } from "./PortalStore.ts";
import type { PortalId } from "../Portal.ts";
import type { Word } from "./PortalStore.ts";

const asDomains = rows(Schema.Struct({ name: Schema.String }));
const asPortals = rows(StoredPortal);

export const makePortalStore = Effect.fn("makePortalStore")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const fitting = (yield* makeFitting())("plugin_portal.portals", StoredPortal);

  const portals = (condition: Statement.Fragment) => sql`
    SELECT id::text, project_id::text AS "projectId", name, audience, label, secret AS sealed, hash,
      CASE WHEN craft_id IS NULL THEN json_build_object('_tag', 'Port', 'environmentId', environment_id, 'port', port)
        ELSE json_build_object('_tag', 'Craft', 'craftId', craft_id) END AS target,
      ${millisOf(sql, "until")} AS until
    FROM plugin_portal.portals WHERE ${condition} ORDER BY opened_at DESC, id
  `;
  const one = (condition: Statement.Fragment) => Effect.map(asPortals(portals(condition)), ([portal]) => portal);

  const domainInStore = Effect.map(
    asDomains(sql`SELECT name FROM plugin_portal.domain`),
    ([domain]) => domain?.name ?? null,
  );

  const setDomain = Effect.fn("PortalStore.setDomain")(function* (name: string | null) {
    yield* name === null
      ? sql`DELETE FROM plugin_portal.domain`
      : sql`
          INSERT INTO plugin_portal.domain (name) VALUES (${name})
          ON CONFLICT (is_only) DO UPDATE SET name = excluded.name
        `;
  });

  const all = fitting(portals(sql`true`));

  const get = Effect.fn("PortalStore.get")((id: string) => one(sql`id = ${uuid(id)}`));

  const labelled = Effect.fn("PortalStore.labelled")((label: string) => one(sql`label = ${label}`));

  const add = Effect.fn("PortalStore.add")(function* (portal: StoredPortal, now: number) {
    const { id, projectId, target, name, audience, label, sealed, hash, until } = portal;
    const [environmentId, port, craftId] =
      target._tag === "Port" ? [target.environmentId, target.port, null] : [null, null, target.craftId];
    yield* sql`DELETE FROM plugin_portal.portals WHERE until <= ${timeOf(now)}`;
    yield* sql`
      INSERT INTO plugin_portal.portals
        (id, project_id, environment_id, port, craft_id, name, audience, label, secret, hash, until, opened_at)
      VALUES (
        ${id}, ${uuid(projectId)}, ${uuid(environmentId)}, ${port}, ${uuid(craftId)}, ${name}, ${audience}, ${label},
        ${sealed}, ${hash}, ${timeOf(until)}, ${timeOf(now)}
      )
    `;
  }, sql.withTransaction);

  const remove = Effect.fn("PortalStore.remove")(function* (id: PortalId) {
    yield* sql`DELETE FROM plugin_portal.portals WHERE id = ${uuid(id)}`;
  });

  const give = Effect.fn("PortalStore.give")(function* ({ hash, portalId, until }: Word, now: number) {
    yield* sql`DELETE FROM plugin_portal.words WHERE until <= ${timeOf(now)}`;
    yield* sql`
      INSERT INTO plugin_portal.words (hash, portal_id, until) VALUES (${hash}, ${portalId}, ${timeOf(until)})
    `;
  }, sql.withTransaction);

  const take = Effect.fn("PortalStore.take")(function* (
    { hash, portalId }: Pick<Word, "hash" | "portalId">,
    now: number,
  ) {
    const taken = yield* sql`
      DELETE FROM plugin_portal.words
      WHERE hash = ${hash} AND portal_id = ${portalId} AND until > ${timeOf(now)} RETURNING 1
    `;
    return taken.length > 0;
  });

  return PortalStore.of({ domain: domainInStore, setDomain, all, get, labelled, add, remove, give, take });
});

export const PortalStoreLive = Layer.effect(PortalStore, makePortalStore());
