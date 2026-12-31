import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** The tables where a text is, as it is or as bytes. */
export const tablesWith = Effect.fnUntraced(function* (text: string) {
  const sql = yield* SqlClient.SqlClient;
  const tables = yield* sql<{ name: string }>`
    SELECT table_name AS name FROM information_schema.tables
    WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
  `;
  const hex = Buffer.from(text).toString("hex");
  const found = yield* Effect.forEach(tables, ({ name }) =>
    Effect.map(
      sql`SELECT 1 FROM ${sql(name)} AS t WHERE strpos(t::text, ${text}) > 0 OR strpos(t::text, ${hex}) > 0 LIMIT 1`,
      (rows) => rows.map(() => name),
    ),
  );
  return found.flat();
});
