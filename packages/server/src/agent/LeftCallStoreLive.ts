import { inserted } from "@loft/database/statements";
import { now, timeOf } from "@loft/database/time";
import { storableJson } from "@loft/database/storable";
import { millisOf, rows, uuid } from "@loft/database/Store";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Struct from "effect/Struct";

import { LeftOutcome } from "../threads/outcomes.ts";
import { LeftCallInThread, LeftCallStore, StoredLeftCall } from "./LeftCallStore.ts";
import { tellingOf } from "./silenceTold.ts";

const asCalls = rows(StoredLeftCall);
const asCallsInThread = rows(LeftCallInThread);
const asKeys = rows(StoredLeftCall.mapFields(Struct.pick(["threadId", "callId"])));
const asNumbers = rows(StoredLeftCall.mapFields(Struct.pick(["n"])));
const asTold = rows(Schema.Struct({ at: Schema.Finite, times: Schema.Int }));
const encodeInput = Schema.encodeEffect(StoredLeftCall.fields.input);
const encodeOutcome = Schema.encodeEffect(LeftOutcome);

export const makeLeftCallStore = Effect.fn("makeLeftCallStore")(function* () {
  const sql = yield* SqlClient.SqlClient;

  const all = sql`
    SELECT thread_id::text AS "threadId", call_id AS "callId", n, tool, input, outcome, ended_by AS "endedBy"
    FROM left_calls ORDER BY left_at, n
  `.pipe(asCalls);

  const ofThread: LeftCallStore["Service"]["ofThread"] = Effect.fn("LeftCallStore.ofThread")((id) =>
    sql`
      SELECT call_id AS "callId", n, tool, input, outcome IS NOT NULL AS "isOver",
        needs_person AS "needsPerson", is_muted AS "isMuted"
      FROM left_calls
      WHERE thread_id = ${uuid(id)} ORDER BY n
    `.pipe(asCallsInThread),
  );

  const running = sql`
    SELECT thread_id::text AS "threadId", call_id AS "callId" FROM left_calls WHERE outcome IS NULL
  `.pipe(asKeys);

  const add: LeftCallStore["Service"]["add"] = Effect.fn("LeftCallStore.add")(function* ({
    threadId,
    callId,
    tool,
    input,
  }) {
    const json = storableJson(yield* Effect.orDie(encodeInput(input)));
    // Several may be left at the same moment, and none sees the number of one that is not committed yet.
    yield* sql`SELECT 1 FROM threads WHERE id = ${threadId} FOR NO KEY UPDATE`;
    const { n } = yield* sql`
      INSERT INTO left_calls (thread_id, call_id, n, tool, input, left_at)
      SELECT ${threadId}, ${callId}, coalesce(max(n), 0) + 1, ${tool}, ${json}, ${yield* now}
      FROM left_calls WHERE thread_id = ${threadId}
      -- It is written again where nobody heard that it was.
      ON CONFLICT (thread_id, call_id) DO UPDATE SET tool = excluded.tool
      RETURNING n
    `.pipe(asNumbers, inserted);
    return n;
  });

  const tellSilent: LeftCallStore["Service"]["tellSilent"] = Effect.fn("LeftCallStore.tellSilent")(function* ({
    threadId,
    callId,
    silent,
    since,
    now: at,
  }) {
    const going = yield* sql`
      SELECT 1 FROM left_calls WHERE thread_id = ${threadId} AND call_id = ${callId} AND outcome IS NULL FOR UPDATE
    `;
    if (going.length === 0) {
      return { nth: undefined, next: undefined };
    }
    const [told] = yield* sql`
      SELECT ${millisOf(sql, "told_at")} AS at, times FROM silent_calls
      WHERE thread_id = ${threadId} AND call_id = ${silent}
    `.pipe(asTold);
    const telling = tellingOf(told, since, at);
    if (telling.nth !== undefined) {
      yield* sql`
        INSERT INTO silent_calls (thread_id, call_id, told_at, times)
        VALUES (${threadId}, ${silent}, ${timeOf(at)}, ${telling.nth})
        ON CONFLICT (thread_id, call_id) DO UPDATE SET times = excluded.times
      `;
    }
    return telling;
  });

  const setNeedsPerson: LeftCallStore["Service"]["setNeedsPerson"] = Effect.fn("LeftCallStore.setNeedsPerson")(
    function* ({ threadId, callId, needsPerson }) {
      yield* sql`
      UPDATE left_calls SET needs_person = ${needsPerson} WHERE thread_id = ${threadId} AND call_id = ${callId}
    `;
    },
  );

  const mute: LeftCallStore["Service"]["mute"] = Effect.fn("LeftCallStore.mute")(function* ({ threadId, callId }) {
    yield* sql`UPDATE left_calls SET is_muted = true WHERE thread_id = ${threadId} AND call_id = ${callId}`;
  });

  const end: LeftCallStore["Service"]["end"] = Effect.fn("LeftCallStore.end")(function* ({
    threadId,
    callId,
    outcome,
    endedBy,
  }) {
    const json = storableJson(yield* Effect.orDie(encodeOutcome(outcome)));
    const ended = yield* sql`
      UPDATE left_calls SET outcome = ${json}, ended_by = ${endedBy}
      WHERE thread_id = ${threadId} AND call_id = ${callId} AND outcome IS NULL RETURNING n
    `;
    return ended.length > 0;
  });

  return LeftCallStore.of({ all, ofThread, running, add, tellSilent, setNeedsPerson, mute, end });
});

export const LeftCallStoreLive = Layer.effect(LeftCallStore, makeLeftCallStore());
