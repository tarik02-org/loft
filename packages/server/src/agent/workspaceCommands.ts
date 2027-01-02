import type { CallId } from "@loft/domain/CallId";
import type { ThreadId } from "@loft/domain/Thread";
import { ask, uuid } from "@loft/database/Store";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * The table `workspace_commands`: which calls have begun a command in the workspace, or to type into a terminal. Nothing
 * holds those, so one that comes again after a restart of the server can only say that nobody knows how far it got.
 */
export const makeWorkspaceCommands = Effect.fn("makeWorkspaceCommands")(function* () {
  const sql = yield* SqlClient.SqlClient;

  return {
    /** Notes that it begins, and answers whether it had not before. */
    begin: (threadId: ThreadId, callId: CallId): Effect.Effect<boolean> =>
      sql`
      INSERT INTO workspace_commands (thread_id, call_id) VALUES (${threadId}, ${callId})
      ON CONFLICT DO NOTHING RETURNING call_id
    `.pipe(
        Effect.map((begun) => begun.length > 0),
        ask,
      ),
    hasBegun: (threadId: ThreadId, callId: CallId): Effect.Effect<boolean> =>
      sql`SELECT 1 FROM workspace_commands WHERE thread_id = ${uuid(threadId)} AND call_id = ${callId}`.pipe(
        Effect.map((begun) => begun.length > 0),
        ask,
      ),
  };
});
