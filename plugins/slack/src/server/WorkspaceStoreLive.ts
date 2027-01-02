import { millisOf, rows, uuid } from "@loft/database/Store";
import { databaseNow, now } from "@loft/database/time";
import { query, rejectable } from "@loft/database/statements";
import { makeConnectionRows } from "@loft/plugin-chat/contract/connectionRows";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import { WorkspaceId } from "../Workspace.ts";
import { StoredWorkspace, WorkspaceStore } from "./WorkspaceStore.ts";
import type { WrittenWorkspace } from "./WorkspaceStore.ts";

const asWorkspaces = rows(StoredWorkspace);
const asIds = rows(Schema.Struct({ id: WorkspaceId }));
const asSealed = rows(Schema.Struct({ name: Schema.String, sealed: Schema.Uint8Array }));

const make = Effect.fn("make")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const { change, heard, notHeard, remove, whileHolding } = yield* makeConnectionRows("plugin_slack.workspaces");

  const stored = (condition: Statement.Fragment) =>
    sql`
      SELECT id::text, team_id AS "teamId", app_id AS "appId", name, url, zone_id::text AS "zoneId", way,
        bot_token AS "botToken", app_token AS "appToken", hook_key::text AS "hookKey", version,
        is_heard AND (way = 'webhook' OR coalesce(held_until > ${databaseNow}, false)) AS "isHeard", problem,
        needs_person AS "needsPerson", token_problem AS "tokenProblem", ${millisOf(sql, "created_at")} AS "createdAt"
      FROM plugin_slack.workspaces WHERE ${condition} ORDER BY created_at, id
    `.pipe(asWorkspaces, query);
  const sealed = (condition: Statement.Fragment) =>
    sql`
      SELECT id::text AS name, signing_secret AS sealed FROM plugin_slack.workspaces
      WHERE signing_secret IS NOT NULL AND ${condition}
    `.pipe(asSealed, query);

  const at = Effect.fn("WorkspaceStore.at")((hookKey: string) =>
    Effect.map(stored(sql`hook_key = ${uuid(hookKey)} AND way = 'webhook'`), ([found]) => found),
  );

  const write = Effect.fn("WorkspaceStore.write")(function* ({
    id,
    teamId,
    appId,
    name,
    url,
    zoneId,
    way,
    botToken,
    appToken,
    hookKey,
    secret,
    version,
  }: WrittenWorkspace) {
    const [written] = yield* sql`
      INSERT INTO plugin_slack.workspaces
        (id, team_id, app_id, name, url, zone_id, way, bot_token, app_token, signing_secret, hook_key, created_at)
      SELECT ${id}::uuid, ${teamId}, ${appId}, ${name}, ${url}, ${uuid(zoneId)}::uuid, ${way}, ${botToken},
        ${appToken},
        coalesce(${secret}::bytea, (SELECT signing_secret FROM plugin_slack.workspaces WHERE id = ${id}::uuid)),
        ${hookKey}::uuid, ${yield* now}
      -- Slack was asked meanwhile, and one that was removed since then does not come back.
      WHERE ${version === null}::boolean OR EXISTS (
        SELECT 1 FROM plugin_slack.workspaces WHERE id = ${id}::uuid AND version = ${version ?? 0}::integer
      )
      ON CONFLICT (id) DO UPDATE SET
        app_id = excluded.app_id, name = excluded.name, url = excluded.url, zone_id = excluded.zone_id,
        way = excluded.way, bot_token = excluded.bot_token, app_token = excluded.app_token,
        signing_secret = excluded.signing_secret, hook_key = excluded.hook_key, version = workspaces.version + 1,
        is_heard = workspaces.is_heard AND workspaces.way = 'webhook' AND excluded.way = 'webhook'
          AND ${secret === null},
        problem = NULL, needs_person = false, token_problem = NULL
      RETURNING id::text
    `.pipe(
      asIds,
      rejectable,
      Effect.catchTag("Rejected", () => Effect.succeed([])),
    );
    return written === undefined ? undefined : (yield* stored(sql`id = ${written.id}::uuid`))[0];
  });

  const secretOf = Effect.fn("WorkspaceStore.secretOf")((id: WorkspaceId) =>
    Effect.map(sealed(sql`id = ${uuid(id)}`), ([found]) => found?.sealed),
  );

  const setTokenProblem = Effect.fn("WorkspaceStore.setTokenProblem")((id: WorkspaceId, problem: string | null) =>
    change(id, sql`token_problem = ${problem}`, sql`token_problem IS NOT DISTINCT FROM ${problem}`),
  );

  const list = stored(sql`true`);
  const secrets = sealed(sql`true`);

  return WorkspaceStore.of({
    heard,
    notHeard,
    remove,
    whileHolding,
    list,
    at,
    write,
    secretOf,
    secrets,
    setTokenProblem,
  });
});

export const WorkspaceStoreLive = Layer.effect(WorkspaceStore, make());
