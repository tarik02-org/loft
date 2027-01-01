import { rows } from "@loft/database/Store";
import { CallId } from "@loft/domain/CallId";
import { ThreadId } from "@loft/domain/Thread";
import { compat } from "@loft/utils/Compat";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { outputPlace, scriptPlace } from "../secrets/places.ts";
import { Secrets } from "../secrets/Secrets.ts";

const call = { threadId: ThreadId, callId: CallId };
const asCalls = rows(
  Schema.Struct({ ...call, n: Schema.Int, input: Schema.NullOr(Schema.String), answer: Schema.NullOr(Schema.String) }),
);
const asOutputs = rows(Schema.Struct({ ...call, output: Schema.NullOr(Schema.String) }));

const sealCalls = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const secrets = yield* Secrets;
  // Seal the original text. JSON 'null' is an answer, SQL NULL is not.
  const seal = (text: string | null, place: string) =>
    text === null ? Effect.succeed(null) : secrets.seal(Redacted.make(text), place);

  const calls = yield* sql`
    SELECT thread_id::text AS "threadId", call_id AS "callId", n,
      CASE WHEN sealed_input IS NULL THEN input END AS input,
      CASE WHEN sealed_answer IS NULL THEN answer END AS answer
    FROM script_calls WHERE sealed_input IS NULL OR input <> 'null' OR answer IS NOT NULL FOR UPDATE
  `.pipe(asCalls);
  for (const id of calls) {
    const input = yield* seal(id.input, scriptPlace(id, id.n, "input"));
    const answer = yield* seal(id.answer, scriptPlace(id, id.n, "answer"));
    yield* sql`
      UPDATE script_calls SET input = 'null', answer = NULL,
        sealed_input = coalesce(sealed_input, ${input}), sealed_answer = coalesce(sealed_answer, ${answer})
      WHERE thread_id = ${id.threadId} AND call_id = ${id.callId} AND n = ${id.n}
    `;
  }

  const outputs = yield* sql`
    SELECT thread_id::text AS "threadId", call_id AS "callId", CASE WHEN sealed_output IS NULL THEN output END AS output
    FROM mcp_calls WHERE output IS NOT NULL FOR UPDATE
  `.pipe(asOutputs);
  for (const id of outputs) {
    const output = yield* seal(id.output, outputPlace(id));
    yield* sql`
      UPDATE mcp_calls SET output = NULL, sealed_output = coalesce(sealed_output, ${output})
      WHERE thread_id = ${id.threadId} AND call_id = ${id.callId}
    `;
  }
});

export const sealCallsUpgrade = compat(
  {
    since: "2027-01-01",
    kind: "upgrade",
    description: "Seal script arguments, answers and MCP previews left by writers before 0028",
    removeWhen: "Every supported database and backup has completed core:seal-calls or contains only sealed calls",
  },
  { name: "seal-calls", kind: "upgrade", run: sealCalls },
);
