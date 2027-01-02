import { rows, uuid } from "@loft/database/Store";
import { databaseNow, now } from "@loft/database/time";
import { inserted } from "@loft/database/statements";
import type { ProjectId } from "@loft/domain/Project";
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

  const all = Effect.suspend(() => shown(sql`true`));
  const ofProject = Effect.fn("BrowserStore.ofProject")((id: ProjectId) => shown(sql`project_id = ${uuid(id)}`));
  const get = Effect.fn("BrowserStore.get")((id: BrowserId) =>
    Effect.map(shown(sql`id = ${uuid(id)}`), ([browser]) => browser),
  );
  const sharing = Effect.fn("BrowserStore.sharing")(({ id, sessionId }: Pick<Browser, "id" | "sessionId">) =>
    shown(sql`session_id = ${sessionId} AND id IS DISTINCT FROM ${uuid(id)}`),
  );

  const begin = Effect.fn("BrowserStore.begin")(
    ({ serverId, projectId, label }: Pick<Browser, "serverId" | "projectId" | "label">) =>
      Effect.flatMap(now, (time) =>
        idOf(sql`
        INSERT INTO plugin_aperture.browsers (server_id, project_id, label, made, goes, created_at, used_at)
        VALUES (${serverId}, ${projectId}, ${label}, true, true, ${time}, ${time}) RETURNING id::text
      `),
      ),
  );

  const made = Effect.fn("BrowserStore.made")(function* (id: BrowserId, sessionId: string) {
    yield* sql`UPDATE plugin_aperture.browsers SET session_id = ${sessionId} WHERE id = ${uuid(id)}`;
  });

  const attach = Effect.fn("BrowserStore.attach")(
    ({ serverId, projectId, sessionId, label, goes }: Omit<Browser, "id" | "isMade">) =>
      Effect.flatMap(now, (time) =>
        idOf(sql`
        INSERT INTO plugin_aperture.browsers (
          server_id, project_id, session_id, label, made, goes, created_at, used_at
        ) VALUES (${serverId}, ${projectId}, ${sessionId}, ${label}, false, ${goes}, ${time}, ${time})
        ON CONFLICT (server_id, session_id, project_id) DO UPDATE SET label = excluded.label
        RETURNING id::text
      `),
      ),
  );

  const used = Effect.fn("BrowserStore.used")(function* (id: BrowserId) {
    yield* sql`UPDATE plugin_aperture.browsers SET used_at = ${yield* now} WHERE id = ${uuid(id)}`;
  });

  const forget = Effect.fn("BrowserStore.forget")(function* (id: BrowserId) {
    yield* sql`DELETE FROM plugin_aperture.browsers WHERE id = ${uuid(id)}`;
  });

  const leftovers: BrowserStore["Service"]["leftovers"] = Effect.fn("BrowserStore.leftovers")((unmadeFor) =>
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
  );

  const holdTunnel: BrowserStore["Service"]["holdTunnel"] = Effect.fn("BrowserStore.holdTunnel")((id, by, lease) =>
    Effect.map(
      sql`
        UPDATE plugin_aperture.browsers SET tunnel_by = ${uuid(by)}, tunnel_until = ${databaseNow} + ${lasting(lease)}
        WHERE id = ${uuid(id)} AND (tunnel_by IS NULL OR tunnel_by = ${uuid(by)} OR tunnel_until < ${databaseNow})
        RETURNING 1
      `,
      (found) => found.length > 0,
    ),
  );

  const letTunnelGo = Effect.fn("BrowserStore.letTunnelGo")(function* (id: BrowserId, by: string) {
    yield* sql`
      UPDATE plugin_aperture.browsers SET tunnel_by = NULL, tunnel_until = NULL
      WHERE id = ${uuid(id)} AND tunnel_by = ${uuid(by)}
    `;
  });

  return BrowserStore.of({
    all,
    ofProject,
    get,
    sharing,
    begin,
    made,
    attach,
    used,
    forget,
    leftovers,
    holdTunnel,
    letTunnelGo,
  });
});

export const BrowserStoreLive = Layer.effect(BrowserStore, makeBrowserStore());
