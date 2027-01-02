import { rows } from "@loft/database/Store";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as Redacted from "effect/Redacted";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import { scriptPlace } from "../secrets/places.ts";
import { Secrets } from "../secrets/Secrets.ts";
import { ScriptJournal } from "./ScriptJournal.ts";
import type { ScriptId } from "./ScriptJournal.ts";
import type { CallAnswer, MadeCall, ScriptStart } from "./ScriptVm.ts";

const Start = Schema.Struct({ seed: Schema.Finite, startedAt: Schema.Finite, tools: Schema.Array(Schema.String) });
const encodeStart = Schema.encodeEffect(Schema.fromJsonString(Start));
const Json = Schema.fromJsonString(Schema.Json);
const encodeJson = Schema.encodeSync(Json);
const decodeJson = Schema.decodeSync(Json);

const asScripts = rows(Schema.Struct({ start: Schema.fromJsonString(Start) }));
const asCalls = rows(
  Schema.Struct({
    n: Schema.Int,
    name: Schema.String,
    sealedInput: Schema.Uint8Array,
    sealedAnswer: Schema.NullOr(Schema.Uint8Array),
    /** The rest is there once it was answered. */
    place: Schema.NullOr(Schema.Int),
    at: Schema.NullOr(Schema.Finite),
    isError: Schema.NullOr(Schema.Boolean),
  }),
);

const queries = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const is = ({ threadId, callId }: ScriptId) => sql`thread_id = ${threadId} AND call_id = ${callId}`;

  const scripts = (condition: Statement.Fragment) => sql`SELECT start FROM scripts WHERE ${condition}`.pipe(asScripts);
  const callsWhere = (condition: Statement.Fragment) =>
    sql`
      SELECT n, name, place, answered_at AS at, is_error AS "isError",
        sealed_input AS "sealedInput", sealed_answer AS "sealedAnswer" FROM script_calls
      WHERE ${condition} ORDER BY n
    `.pipe(asCalls);

  return { sql, is, scripts, callsWhere };
});

export const storedScripts = Effect.flatMap(queries, ({ sql, scripts, callsWhere }) =>
  Effect.all([scripts(sql`true`), callsWhere(sql`true`)]),
);

export const makeScriptJournal = Effect.fn("makeScriptJournal")(function* () {
  const { sql, is, scripts, callsWhere } = yield* queries;
  const secrets = yield* Secrets;
  const seal = (value: Schema.Json, place: string) =>
    Effect.map(secrets.seal(Redacted.make(encodeJson(value)), place), Base64.encode);
  const open = (bytes: Uint8Array, place: string) =>
    Effect.map(Effect.orDie(secrets.open(bytes, place)), (text) => decodeJson(Redacted.value(text)));

  const find = Effect.fn("ScriptJournal.find")(function* (id: ScriptId) {
    const [script] = yield* scripts(is(id));
    if (script === undefined) {
      return undefined;
    }
    const calls = yield* Effect.forEach(
      yield* callsWhere(is(id)),
      Effect.fnUntraced(function* (row) {
        const { n, sealedInput, sealedAnswer } = row;
        return {
          ...row,
          input: yield* open(sealedInput, scriptPlace(id, n, "input")),
          answer: sealedAnswer === null ? null : yield* open(sealedAnswer, scriptPlace(id, n, "answer")),
        };
      }),
    );
    return {
      start: script.start,
      made: calls.map(({ n, name, input }) => ({ n, name, input })),
      answers: calls
        .flatMap(({ n, place, at, answer, isError }) =>
          place === null || at === null ? [] : [{ n, place, at, value: answer, isError: isError === true }],
        )
        .toSorted((one, other) => one.place - other.place)
        .map(({ n, at, value, isError }) => ({ n, at, value, isError })),
    };
  });

  const openInJournal = Effect.fn("ScriptJournal.open")(function* (id: ScriptId, start: ScriptStart) {
    const text = yield* Effect.orDie(encodeStart(start));
    yield* sql`
      INSERT INTO scripts (thread_id, call_id, start) VALUES (${id.threadId}, ${id.callId}, ${text})
      ON CONFLICT DO NOTHING
    `;
    return yield* find(id);
  });

  const made = Effect.fn("ScriptJournal.made")(function* (id: ScriptId, calls: ReadonlyArray<MadeCall>) {
    const inputs = yield* Effect.forEach(calls, ({ n, input }) => seal(input, scriptPlace(id, n, "input")));
    const added = yield* sql`
      INSERT INTO script_calls (thread_id, call_id, n, name, input, sealed_input)
      SELECT ${id.threadId}::uuid, ${id.callId}, n, name, 'null', decode(payload, 'base64') FROM unnest(
        ${calls.map(({ n }) => n)}::int[],
        ${calls.map(({ name }) => name)}::text[],
        ${inputs}::text[]
      ) AS c(n,name,payload)
      ON CONFLICT DO NOTHING RETURNING n
    `.pipe(rows(Schema.Struct({ n: Schema.Int })));
    return new Set(added.map(({ n }) => n));
  });

  const answered = Effect.fn("ScriptJournal.answered")(function* (
    id: ScriptId,
    answers: ReadonlyArray<CallAnswer>,
    after: number,
  ) {
    const payloads = yield* Effect.forEach(answers, ({ n, value }) => seal(value, scriptPlace(id, n, "answer")));
    yield* sql`
      UPDATE script_calls c
      SET place = a.place, answered_at = a.at, answer = NULL, sealed_answer = decode(a.answer, 'base64'), is_error = a.is_error
      FROM unnest(
        ${answers.map(({ n }) => n)}::int[],
        ${answers.map((_, index) => after + index + 1)}::int[],
        ${answers.map(({ at }) => at)}::float8[],
        ${payloads}::text[],
        ${answers.map(({ isError }) => isError)}::boolean[]
      ) AS a (n, place, at, answer, is_error)
      WHERE ${is(id)} AND c.n = a.n
    `;
  });

  const forget = Effect.fn("ScriptJournal.forget")(function* (id: ScriptId) {
    yield* sql`DELETE FROM scripts WHERE ${is(id)}`;
  });

  return ScriptJournal.of({ find, open: openInJournal, made, answered, forget });
});

export const ScriptJournalLive = Layer.effect(ScriptJournal, makeScriptJournal());
