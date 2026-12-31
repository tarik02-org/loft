import { rows, uuid } from "@loft/database/Store";
import { databaseNow, now } from "@loft/database/time";
import { inserted } from "@loft/database/statements";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import { Browser, BrowserId } from "../Browser.ts";
import { BrowserStore, Leftover } from "./BrowserStore.ts";

const asBrowsers = rows(Browser);
const asIds = rows(Schema.Struct({ id: BrowserId }));
const asLeftovers = rows(Leftover);
const idOf = (statement: Statement.Statement<object>) =>
  statement.pipe(
    asIds,
    inserted,
    Effect.map(({ id }) => id),
  );

export const makeBrowserStore = Effect.fn("makeBrowserStore")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const lasting = (time: Duration.Duration) => sql`${Duration.toSeconds(time)}::float8 * interval '1 second'`;
  const shown = (condition: Statement.Fragment) =>
    asBrowsers(sql`
      SELECT id::text, server_id::text AS "serverId", project_id::text AS "projectId", session_id AS "sessionId",
        label, made AS "isMade", goes
      FROM plugin_aperture.browsers
      WHERE project_id IS NOT NULL AND session_id IS NOT NULL AND ${condition} ORDER BY used_at DESC, created_at DESC
    `);

  return BrowserStore.of({
    all: Effect.suspend(() => shown(sql`true`)),
    ofProject: (id) => shown(sql`project_id = ${uuid(id)}`),
    get: (id) => Effect.map(shown(sql`id = ${uuid(id)}`), ([browser]) => browser),
    sharing: ({ id, sessionId }) => shown(sql`session_id = ${sessionId} AND id IS DISTINCT FROM ${uuid(id)}`),
    begin: ({ serverId, projectId, label }) =>
      Effect.flatMap(now, (time) =>
        idOf(sql`
          INSERT INTO plugin_aperture.browsers (server_id, project_id, label, made, goes, created_at, used_at)
          VALUES (${serverId}, ${projectId}, ${label}, true, true, ${time}, ${time}) RETURNING id::text
        `),
      ),
    made: Effect.fn("BrowserStore.made")(function* (id, sessionId) {
      yield* sql`UPDATE plugin_aperture.browsers SET session_id = ${sessionId} WHERE id = ${uuid(id)}`;
    }),
    attach: ({ serverId, projectId, sessionId, label, goes }) =>
      Effect.flatMap(now, (time) =>
        idOf(sql`
          INSERT INTO plugin_aperture.browsers (
            server_id, project_id, session_id, label, made, goes, created_at, used_at
          ) VALUES (${serverId}, ${projectId}, ${sessionId}, ${label}, false, ${goes}, ${time}, ${time})
          ON CONFLICT (server_id, session_id, project_id) DO UPDATE SET label = excluded.label
          RETURNING id::text
        `),
      ),
    used: Effect.fn("BrowserStore.used")(function* (id) {
      yield* sql`UPDATE plugin_aperture.browsers SET used_at = ${yield* now} WHERE id = ${uuid(id)}`;
    }),
    forget: Effect.fn("BrowserStore.forget")(function* (id) {
      yield* sql`DELETE FROM plugin_aperture.browsers WHERE id = ${uuid(id)}`;
    }),
    leftovers: (unmadeFor) =>
      Effect.flatMap(now, (time) =>
        asLeftovers(sql`
          SELECT b.id::text, b.server_id::text AS "serverId", b.session_id AS "sessionId",
            b.goes AND NOT EXISTS (
              SELECT 1 FROM plugin_aperture.browsers o
              WHERE o.server_id = b.server_id AND o.session_id = b.session_id AND o.project_id IS NOT NULL
            ) AS goes
          FROM plugin_aperture.browsers b
          WHERE b.project_id IS NULL OR (b.session_id IS NULL AND b.created_at < ${time} - ${lasting(unmadeFor)})
        `),
      ),
    holdTunnel: (id, by, lease) =>
      Effect.map(
        sql`
          UPDATE plugin_aperture.browsers SET tunnel_by = ${uuid(by)}, tunnel_until = ${databaseNow} + ${lasting(lease)}
          WHERE id = ${uuid(id)} AND (tunnel_by IS NULL OR tunnel_by = ${uuid(by)} OR tunnel_until < ${databaseNow})
          RETURNING 1
        `,
        (found) => found.length > 0,
      ),
    letTunnelGo: Effect.fn("BrowserStore.letTunnelGo")(function* (id, by) {
      yield* sql`
        UPDATE plugin_aperture.browsers SET tunnel_by = NULL, tunnel_until = NULL
        WHERE id = ${uuid(id)} AND tunnel_by = ${uuid(by)}
      `;
    }),
  });
});

export const BrowserStoreLive = Layer.effect(BrowserStore, makeBrowserStore());
