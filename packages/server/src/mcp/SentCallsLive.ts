import { CallId } from "@loft/domain/CallId";
import { McpWaiting } from "@loft/mcp/McpConnection";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { query } from "@loft/database/statements";
import { rows } from "@loft/database/Store";
import { Secrets } from "../secrets/Secrets.ts";
import { SentCalls } from "./SentCalls.ts";
import type { SentCallId, SentCallState } from "./SentCalls.ts";

const encodeWaitingJson = Schema.encodeEffect(Schema.fromJsonString(McpWaiting));
const decodeWaitingJson = Schema.decodeEffect(Schema.fromJsonString(McpWaiting));

const FRESH: SentCallState = { isLost: false, round: 0, waiting: null };

const asCalls = rows(
  Schema.Struct({ sent: Schema.Boolean, round: Schema.Int, sealed: Schema.NullOr(Schema.Uint8Array) }),
);
const asOutputs = rows(
  Schema.Struct({ callId: CallId, output: Schema.String, sealed: Schema.NullOr(Schema.Uint8Array) }),
);

export const callPlace = ({ threadId, callId }: SentCallId) => `mcp-call:${threadId}:${callId}`;

export const outputPlace = ({ threadId, callId }: SentCallId) => `script-output:${threadId}:${callId}`;

export const makeSentCalls = Effect.fn("makeSentCalls")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const secrets = yield* Secrets;

  const is = ({ threadId, callId }: SentCallId) => sql`thread_id = ${threadId} AND call_id = ${callId}`;

  const outputsOf = ({ threadId, callId }: SentCallId) =>
    sql`
      SELECT call_id AS "callId", coalesce(output, '') AS output, sealed_output AS sealed FROM mcp_calls
      WHERE thread_id = ${threadId} AND starts_with(call_id, ${`${callId}/`}) AND (output IS NOT NULL OR sealed_output IS NOT NULL)
    `.pipe(asOutputs);

  return SentCalls.of({
    state: Effect.fn("SentCalls.state")(function* (call) {
      const [row] = yield* sql`SELECT sent, round, sealed FROM mcp_calls WHERE ${is(call)}`.pipe(asCalls);
      if (row === undefined) {
        return FRESH;
      }
      const { sent: isLost, round, sealed } = row;
      if (sealed === null) {
        return { isLost, round, waiting: null };
      }
      const text = yield* Effect.orDie(secrets.open(sealed, callPlace(call)));
      return { isLost, round, waiting: yield* decodeWaitingJson(Redacted.value(text)) };
    }, query),
    sent: Effect.fn("SentCalls.sent")(function* ({ threadId, callId }) {
      yield* sql`
        INSERT INTO mcp_calls (thread_id, call_id, sent) VALUES (${threadId}, ${callId}, true)
        ON CONFLICT (thread_id, call_id) DO UPDATE SET sent = true
      `;
    }, query),
    refused: Effect.fn("SentCalls.refused")(function* (call) {
      yield* sql`UPDATE mcp_calls SET sent = false WHERE ${is(call)}`;
    }, query),
    asked: Effect.fn("SentCalls.asked")(function* (call, waiting) {
      // It is the server's own text, and as good as a secret.
      const sealed = yield* secrets.seal(Redacted.make(yield* encodeWaitingJson(waiting)), callPlace(call));
      yield* sql`UPDATE mcp_calls SET sent = false, round = round + 1, sealed = ${sealed} WHERE ${is(call)}`;
    }, query),
    answered: Effect.fn("SentCalls.answered")(function* (call, output) {
      const sealed = yield* secrets.seal(Redacted.make(output), outputPlace(call));
      yield* sql`UPDATE mcp_calls SET output = NULL, sealed_output = ${sealed} WHERE ${is(call)}`;
    }, query),
    outputs: Effect.fn("SentCalls.outputs")(function* (script) {
      const outputs = yield* outputsOf(script);
      const result = new Map<CallId, string>();
      for (const { callId, output, sealed } of outputs) {
        const place = outputPlace({ threadId: script.threadId, callId });
        result.set(callId, sealed === null ? output : Redacted.value(yield* Effect.orDie(secrets.open(sealed, place))));
      }
      return result;
    }, query),
    ended: Effect.fn("SentCalls.ended")(function* ({ threadId, callId }) {
      yield* sql`
        DELETE FROM mcp_calls
        WHERE thread_id = ${threadId} AND (call_id = ${callId} OR starts_with(call_id, ${`${callId}/`}))
      `;
    }, query),
  });
});

export const SentCallsLive = Layer.effect(SentCalls, makeSentCalls());
