import { makeFitting, rows, uuid } from "@loft/database/Store";
import { McpAt } from "@loft/domain/McpServer";
import type { ThreadId } from "@loft/domain/Thread";
import type { McpServerName } from "@loft/domain/McpServer";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import { McpSeen } from "./McpRegistry.ts";
import { ThreadServer, ThreadServerStore } from "./ThreadServerStore.ts";

const encodeAt = Schema.encodeEffect(Schema.fromJsonString(McpAt));
const encodeSeen = Schema.encodeEffect(Schema.fromJsonString(McpSeen));

export const makeThreadServerStore = Effect.fn("makeThreadServerStore")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const fitting = (yield* makeFitting())("thread_mcp_servers", ThreadServer, "name");
  const servers = (condition: Statement.Fragment) => sql`
    SELECT thread_id::text AS "threadId", name, at, credential, call_id AS "callId", seen
    FROM thread_mcp_servers WHERE ${condition} ORDER BY thread_id, name
  `;

  const all = rows(ThreadServer)(servers(sql`true`));
  const ofThread = Effect.fn("ThreadServerStore.ofThread")((id: ThreadId) =>
    fitting(servers(sql`thread_id = ${uuid(id)}`)),
  );

  const put = Effect.fn("ThreadServerStore.put")(function* ({
    threadId,
    name,
    at,
    credential,
    callId,
    seen,
  }: ThreadServer) {
    const json = yield* Effect.orDie(encodeAt(at));
    const said = seen === null ? null : yield* Effect.orDie(encodeSeen(seen));
    yield* sql`
      INSERT INTO thread_mcp_servers (thread_id, name, at, credential, call_id, seen)
      VALUES (${threadId}, ${name}, ${json}::text::jsonb, ${credential}, ${callId}, ${said})
      ON CONFLICT (thread_id, name) DO UPDATE SET at = excluded.at, credential = excluded.credential,
        call_id = excluded.call_id, seen = excluded.seen
    `;
  });

  const see = Effect.fn("ThreadServerStore.see")(function* (
    { threadId, name, callId }: Pick<ThreadServer, "threadId" | "name" | "callId">,
    seen: McpSeen,
  ) {
    const said = yield* Effect.orDie(encodeSeen(seen));
    yield* sql`
      UPDATE thread_mcp_servers SET seen = ${said}
      WHERE thread_id = ${threadId} AND name = ${name} AND call_id = ${callId}
    `;
  });

  const remove = Effect.fn("ThreadServerStore.remove")((id: ThreadId, name: McpServerName) =>
    Effect.asVoid(sql`DELETE FROM thread_mcp_servers WHERE thread_id = ${id} AND name = ${name}`),
  );

  return ThreadServerStore.of({ all, ofThread, put, see, remove });
});

export const ThreadServerStoreLive = Layer.effect(ThreadServerStore, makeThreadServerStore());
