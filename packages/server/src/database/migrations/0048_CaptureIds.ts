import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

/** Gives each capture that was kept without an ID one of its own, in every place that keeps them. */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  // The ID of one that has it wins. Their order stays, as the paths of long texts go by it.
  const named = (captures: Statement.Fragment) => sql`(
    SELECT jsonb_agg(jsonb_build_object('id', gen_random_uuid()::text) || one ORDER BY nth)
    FROM jsonb_array_elements(${captures}) WITH ORDINALITY AS captures (one, nth)
  )`;

  for (const [table, column] of [
    ["items", "head"],
    ["thread_inbox", "message"],
  ] as const) {
    yield* sql`
      UPDATE ${sql(table)} SET ${sql(column)} = jsonb_set(${sql(column)}, '{captures}', ${named(sql`${sql(column)}->'captures'`)})
      WHERE jsonb_path_exists(${sql(column)}, '$.captures[*] ? (!exists (@.id))')
    `;
    yield* sql`
      UPDATE ${sql(table)} SET ${sql(column)} = jsonb_set(${sql(column)}, '{along,captures}', ${named(sql`${sql(column)}#>'{along,captures}'`)})
      WHERE jsonb_path_exists(${sql(column)}, '$.along.captures[*] ? (!exists (@.id))')
    `;
  }

  yield* sql`
    UPDATE left_calls SET outcome =
      jsonb_set(outcome::jsonb, '{along,captures}', ${named(sql`outcome::jsonb#>'{along,captures}'`)})::text
    WHERE jsonb_path_exists(outcome::jsonb, '$.along.captures[*] ? (!exists (@.id))')
  `;

  yield* sql`
    UPDATE requests SET ask = jsonb_set(ask, '{questions}', (
      SELECT jsonb_agg(CASE
        WHEN jsonb_path_exists(question, '$.along.captures[*]')
          THEN jsonb_set(question, '{along,captures}', ${named(sql`question#>'{along,captures}'`)})
        ELSE question
      END ORDER BY place)
      FROM jsonb_array_elements(ask->'questions') WITH ORDINALITY AS questions (question, place)
    ))
    WHERE jsonb_path_exists(ask, '$.questions[*].along.captures[*] ? (!exists (@.id))')
  `;
});
