import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE INDEX thread_inbox_agent_task ON thread_inbox (thread_id, seq DESC)
      WHERE message->>'_tag' = 'User' AND message->>'from' = 'agent' AND message->'by' IS NULL
  `;
  yield* sql`
    CREATE INDEX thread_inbox_position ON thread_inbox (thread_id, position, created_at)
      WHERE position IS NOT NULL
  `;
  yield* sql`
    CREATE INDEX turns_ended_at ON turns (ended_at, branch_id)
      WHERE ended_at IS NOT NULL
  `;
  yield* sql`
    CREATE INDEX thread_wakes_subscription ON thread_wakes (subscription_id, told_at)
      WHERE subscription_id IS NOT NULL
  `;
});
