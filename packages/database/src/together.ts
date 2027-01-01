import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Request from "effect/Request";
import * as RequestResolver from "effect/RequestResolver";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import type * as Statement from "effect/sql/Statement";

import { InTransaction } from "./statements.ts";
import { rows } from "./Store.ts";

type Row = Readonly<Record<string, unknown>>;
type Rows = ReadonlyArray<Row>;

class Asked extends Request.Class<
  { readonly sql: SqlClient.SqlClient; readonly statement: Statement.Fragment },
  Rows,
  SqlError.SqlError
> {}

const asAnswers = rows(
  Schema.Struct({ answers: Schema.Array(Schema.Array(Schema.Record(Schema.String, Schema.Unknown))) }),
);

/** One statement for all of them, with what each answers. */
const askAll = (sql: SqlClient.SqlClient, statements: ReadonlyArray<Statement.Fragment>) =>
  Effect.map(
    asAnswers(sql`
      SELECT json_build_array(${sql.csv(
        statements.map((one) => sql`(SELECT coalesce(json_agg(r), '[]') FROM (${one}) r)`),
      )}) AS answers
    `),
    ([found]) => found?.answers ?? [],
  );

const resolver = RequestResolver.makeWith<Asked>({
  batchKey: ({ request }) => request.sql,
  delay: Effect.yieldNow,
  collectWhile: () => true,
  runAll: (entries) => {
    const [
      {
        request: { sql },
      },
    ] = entries;
    const alone = Effect.forEach(
      entries,
      (entry) =>
        Effect.map(Effect.exit(askAll(sql, [entry.request.statement])), (exit) => {
          entry.completeUnsafe(Exit.map(exit, ([found = []]) => found));
        }),
      { discard: true },
    );
    return entries.length === 1
      ? alone
      : askAll(
          sql,
          entries.map(({ request }) => request.statement),
        ).pipe(
          Effect.map((answers) => {
            for (const [index, entry] of entries.entries()) {
              entry.completeUnsafe(Exit.succeed(answers[index] ?? []));
            }
          }),
          // What is wrong with one is no matter of the others.
          Effect.catchTag("SqlError", () => alone),
        );
  },
});

/**
 * A statement that goes to the database as one with those that others ask at the same time, so that all of them are one
 * trip. For lists that are read for each message, such as what a plugin has for threads. It answers with what JSON has:
 * texts, numbers, booleans, and lists and objects of them.
 */
export const together = (
  sql: SqlClient.SqlClient,
  statement: Statement.Fragment,
): Effect.Effect<Rows, SqlError.SqlError> =>
  Effect.flatMap(InTransaction, (isIn) =>
    // Only its own connection sees what a transaction has written.
    isIn
      ? Effect.map(askAll(sql, [statement]), ([found = []]) => found)
      : Effect.request(new Asked({ sql, statement }), resolver),
  );
