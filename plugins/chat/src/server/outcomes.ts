import { ask, rows } from "@loft/database/Store";
import { ProjectId } from "@loft/domain/Project";
import { ThreadId } from "@loft/domain/Thread";
import { Outcomes } from "@loft/plugin/server/Outcomes";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

const asServing = rows(Schema.Struct({ projectId: ProjectId, threadId: ThreadId, called: Schema.String }));

/** A thread that somebody in a chat may write to again stays in the list: nobody there sees what is settled here. */
export const makeKnown = Effect.fn("makeKnown")(function* () {
  const sql = yield* SqlClient.SqlClient;

  return {
    all: sql`
    SELECT DISTINCT ON (i.thread_id) t.project_id::text AS "projectId", i.thread_id::text AS "threadId",
      coalesce(i.called, 'a chat') AS called
    FROM plugin_chat.ties i JOIN threads t ON t.id = i.thread_id
    WHERE NOT i.is_first ORDER BY i.thread_id, i.last_at DESC
  `.pipe(
      asServing,
      ask,
      Effect.map((all) =>
        all.map(({ called, ...of }) => ({
          ...of,
          _tag: "NotYet" as const,
          because: `answers in ${called}`,
          isPlanned: true,
        })),
      ),
    ),
  };
});
export const outcomes = Outcomes.addMade(makeKnown());
