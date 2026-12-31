import { makeFitting, rows, uuid } from "@loft/database/Store";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import { AnsweredServer, AnsweredServerStore } from "./AnsweredServerStore.ts";

export const makeAnsweredServerStore = Effect.fn("makeAnsweredServerStore")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const fitting = (yield* makeFitting)("answered_mcp_servers", AnsweredServer, "entry");
  const answered = (condition: Statement.Fragment) => sql`
    SELECT project_id::text AS "projectId", environment_id::text AS "environmentId", file, entry, digest, server
    FROM answered_mcp_servers WHERE ${condition} ORDER BY project_id, environment_id, file, entry
  `;
  return AnsweredServerStore.of({
    all: rows(AnsweredServer)(answered(sql`true`)),
    ofProject: (id) => fitting(answered(sql`project_id = ${uuid(id)}`)),
    put: ({ projectId, environmentId, file, entry, digest, server }) =>
      Effect.asVoid(sql`
        INSERT INTO answered_mcp_servers (project_id, environment_id, file, entry, digest, server)
        VALUES (${projectId}, ${environmentId}, ${file}, ${entry}, ${digest}, ${server})
        ON CONFLICT (project_id, environment_id, file, entry)
        DO UPDATE SET digest = excluded.digest, server = excluded.server
      `),
  });
});

export const AnsweredServerStoreLive = Layer.effect(AnsweredServerStore, makeAnsweredServerStore());
