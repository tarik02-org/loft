import { rows } from "@loft/database/Store";
import { ProjectId } from "@loft/domain/Project";
import { ThreadId } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import type { ConnectionId } from "../../contract/Chat.ts";

const asWorkspaces = rows(Schema.Struct({ projectId: Schema.NullOr(ProjectId), inboxId: Schema.NullOr(ThreadId) }));

/** What Loft has made for a workspace: its project, and the thread for all that has none of its own. */
export const makeWorkspaces = Effect.fn("makeWorkspaces")(function* () {
  const sql = yield* SqlClient.SqlClient;
  return {
    /** Nobody else makes any of it until the transaction ends. */
    lock: Effect.fn("Workspaces.lock")(function* (id: ConnectionId) {
      yield* sql`INSERT INTO plugin_chat.workspaces (connection_id) VALUES (${id}) ON CONFLICT DO NOTHING`;
      const [found] = yield* sql`
        SELECT project_id::text AS "projectId", inbox_id::text AS "inboxId" FROM plugin_chat.workspaces
        WHERE connection_id = ${id} FOR UPDATE
      `.pipe(asWorkspaces);
      return found ?? { projectId: null, inboxId: null };
    }),
    setProject: Effect.fn("Workspaces.setProject")(function* (id: ConnectionId, projectId: ProjectId) {
      yield* sql`UPDATE plugin_chat.workspaces SET project_id = ${projectId} WHERE connection_id = ${id}`;
    }),
    setInbox: Effect.fn("Workspaces.setInbox")(function* (id: ConnectionId, threadId: ThreadId) {
      yield* sql`UPDATE plugin_chat.workspaces SET inbox_id = ${threadId} WHERE connection_id = ${id}`;
    }),
  };
});
