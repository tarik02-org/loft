import { rows } from "@loft/database/Store";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import { ScriptJournal } from "./ScriptJournal.ts";
import type { ScriptId } from "./ScriptJournal.ts";

const Start = Schema.Struct({ seed: Schema.Finite, startedAt: Schema.Finite, tools: Schema.Array(Schema.String) });
const encodeStart = Schema.encodeEffect(Schema.fromJsonString(Start));
// As JSON in a text, since PostgreSQL has no place for a zero byte, which a command may well print.
const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Json));

const asScripts = rows(Schema.Struct({ start: Schema.fromJsonString(Start) }));
const asCalls = rows(
  Schema.Struct({
    n: Schema.Int,
    name: Schema.String,
    input: Schema.fromJsonString(Schema.Json),
    /** The rest is there once it was answered. */
    place: Schema.NullOr(Schema.Int),
    at: Schema.NullOr(Schema.Finite),
    answer: Schema.NullOr(Schema.fromJsonString(Schema.Json)),
    isError: Schema.NullOr(Schema.Boolean),
  }),
);

export const makeScriptJournal = Effect.fn("makeScriptJournal")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const is = ({ threadId, callId }: ScriptId) => sql`thread_id = ${threadId} AND call_id = ${callId}`;

  const scripts = (condition: Statement.Fragment) => sql`SELECT start FROM scripts WHERE ${condition}`.pipe(asScripts);
  const callsWhere = (condition: Statement.Fragment) =>
    sql`
      SELECT n, name, input, place, answered_at AS at, answer, is_error AS "isError" FROM script_calls
      WHERE ${condition} ORDER BY n
    `.pipe(asCalls);

  const find = Effect.fn("ScriptJournal.find")(function* (id: ScriptId) {
    const [script] = yield* scripts(is(id));
    if (script === undefined) {
      return undefined;
    }
    const calls = yield* callsWhere(is(id));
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

  return ScriptJournal.of({
    all: Effect.all([scripts(sql`true`), callsWhere(sql`true`)]),
    find,
    open: Effect.fn("ScriptJournal.open")(function* (id, start) {
      const text = yield* Effect.orDie(encodeStart(start));
      yield* sql`
        INSERT INTO scripts (thread_id, call_id, start) VALUES (${id.threadId}, ${id.callId}, ${text})
        ON CONFLICT DO NOTHING
      `;
      return yield* find(id);
    }),
    made: Effect.fn("ScriptJournal.made")(function* ({ threadId, callId }, calls) {
      yield* sql`
        INSERT INTO script_calls (thread_id, call_id, n, name, input)
        SELECT ${threadId}::uuid, ${callId}, * FROM unnest(
          ${calls.map(({ n }) => n)}::int[],
          ${calls.map(({ name }) => name)}::text[],
          ${calls.map(({ input }) => encodeJson(input))}::text[]
        )
        ON CONFLICT DO NOTHING
      `;
    }),
    answered: Effect.fn("ScriptJournal.answered")(function* (id, answers, after) {
      yield* sql`
        UPDATE script_calls c
        SET place = a.place, answered_at = a.at, answer = a.answer, is_error = a.is_error
        FROM unnest(
          ${answers.map(({ n }) => n)}::int[],
          ${answers.map((_, index) => after + index + 1)}::int[],
          ${answers.map(({ at }) => at)}::float8[],
          ${answers.map(({ value }) => encodeJson(value))}::text[],
          ${answers.map(({ isError }) => isError)}::boolean[]
        ) AS a (n, place, at, answer, is_error)
        WHERE ${is(id)} AND c.n = a.n
      `;
    }),
    hide: Effect.fn("ScriptJournal.hide")(function* (id, hidden) {
      const calls = yield* callsWhere(is(id));
      yield* sql`
        UPDATE script_calls c SET input = h.input, answer = CASE WHEN c.answer IS NULL THEN NULL ELSE h.answer END
        FROM unnest(
          ${calls.map(({ n }) => n)}::int[],
          ${calls.map(({ input }) => encodeJson(hidden(input)))}::text[],
          ${calls.map(({ answer }) => encodeJson(hidden(answer)))}::text[]
        ) AS h (n, input, answer)
        WHERE ${is(id)} AND c.n = h.n
      `;
    }),
    forget: Effect.fn("ScriptJournal.forget")(function* (id) {
      yield* sql`DELETE FROM scripts WHERE ${is(id)}`;
    }),
  });
});

export const ScriptJournalLive = Layer.effect(ScriptJournal, makeScriptJournal());
