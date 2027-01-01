// @module-tag database
import { rows } from "@loft/database/Store";
import { runUpgrades } from "@loft/database/upgrades";
import { CallId, callOfScript } from "@loft/domain/CallId";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { coreUpgrades } from "../src/database/Database.ts";
import { makeSentCalls } from "../src/mcp/SentCallsLive.ts";
import { makeScriptJournal } from "../src/scripts/ScriptJournalLive.ts";
import { START, madeCall } from "./support/contracts/scriptJournal.ts";
import { SecretsHere } from "./support/kits/credentialsHere.ts";
import { MigratedDatabase } from "./support/loft/migratedDatabase.ts";
import { threadRow } from "./support/loft/threadRow.ts";

it.effect("seals calls left by a nightly without changing replay, waiting calls or already sealed parts", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const journal = yield* makeScriptJournal();
    const sent = yield* makeSentCalls();
    const threadId = yield* threadRow(sql);
    const callId = CallId.make("script");
    const id = { threadId, callId };
    const call = (n: number) => ({ threadId, callId: callOfScript(callId, n) });

    yield* journal.open(id, START);
    yield* sql`INSERT INTO script_calls (thread_id, call_id, n, name, input, place, answered_at, answer, is_error) VALUES
      (${threadId}, ${callId}, 1, 'bash', '"old"', 1, 7, 'null', false),
      (${threadId}, ${callId}, 2, 'bash', 'null', NULL, NULL, NULL, NULL),
      (${threadId}, ${callId}, 3, 'bash', '{}', NULL, NULL, NULL, NULL)`;
    yield* journal.answered(id, [{ n: 3, at: 9, value: "sealed", isError: true }], 1);
    yield* journal.made(id, [madeCall(4, "new")]);
    yield* sql`
      UPDATE script_calls SET input = '"stale"', answer = '"answer"', place = 3, answered_at = 10, is_error = false
      WHERE thread_id = ${threadId} AND n = 4
    `;
    yield* sql`INSERT INTO mcp_calls (thread_id, call_id, output) VALUES (${threadId}, ${call(1).callId}, ''), (${threadId}, ${call(3).callId}, 'old preview')`;
    yield* sent.sent(call(2));
    yield* sent.sent(call(4));
    yield* sent.answered(call(4), "new preview");

    yield* sql`UPDATE mcp_calls SET output = 'stale' WHERE thread_id = ${threadId} AND call_id = ${call(4).callId}`;

    const bytes = sql`
      SELECT sealed_input AS input, sealed_answer AS answer FROM script_calls WHERE thread_id = ${threadId} ORDER BY n
    `.pipe(rows(Schema.Struct({ input: Schema.NullOr(Schema.Uint8Array), answer: Schema.NullOr(Schema.Uint8Array) })));
    const preview = sql`SELECT sealed_output FROM mcp_calls WHERE thread_id = ${threadId} AND call_id = ${call(4).callId}`;
    const before = yield* bytes;
    const sealed = yield* preview;
    const upgrade = runUpgrades({ _tag: "Core" }, coreUpgrades);
    yield* upgrade;

    expect(
      yield* sql`
        SELECT n FROM script_calls WHERE thread_id = ${threadId} AND (
          input <> 'null' OR answer IS NOT NULL OR sealed_input IS NULL OR (place IS NULL) <> (sealed_answer IS NULL)
        )
      `,
    ).toEqual([]);
    expect(yield* sql`SELECT call_id FROM mcp_calls WHERE thread_id = ${threadId} AND output IS NOT NULL`).toEqual([]);
    const after = yield* bytes;
    expect(after[2]?.answer).toEqual(before[2]?.answer);
    expect(after[3]?.input).toEqual(before[3]?.input);
    expect((yield* upgrade).applied).toEqual([]);
    yield* sql`DELETE FROM applied_upgrades WHERE id = 'core:seal-calls'`;
    expect((yield* upgrade).applied).toEqual(["core:seal-calls"]);
    expect(yield* bytes).toEqual(after);
    expect(yield* preview).toEqual(sealed);
    expect(yield* sent.outputs(id)).toEqual(
      new Map([
        [call(1).callId, ""],
        [call(3).callId, "old preview"],
        [call(4).callId, "new preview"],
      ]),
    );
    expect(yield* sent.state(call(2))).toMatchObject({ isLost: true });
    expect(yield* journal.find(id)).toEqual({
      start: START,
      made: [madeCall(1, "old"), madeCall(2, null), madeCall(3, {}), madeCall(4, "new")],
      answers: [
        { n: 1, at: 7, value: null, isError: false },
        { n: 3, at: 9, value: "sealed", isError: true },
        { n: 4, at: 10, value: "answer", isError: false },
      ],
    });
  }).pipe(Effect.provide([MigratedDatabase, SecretsHere])),
);
