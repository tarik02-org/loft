import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { rows } from "@loft/database/Store";

const Column = Schema.Struct({
  table: Schema.String,
  name: Schema.String,
  type: Schema.String,
  /** Whether a row can be written without it. */
  isLeftOut: Schema.Boolean,
  /** Whether nothing can be written there. An older version may do so, whatever is there without its saying anything. */
  isEmptied: Schema.Boolean,
});
const Rule = Schema.Struct({ table: Schema.String, says: Schema.String, columns: Schema.Array(Schema.String) });
const asColumns = rows(Column);
const asRules = rows(Rule);

/** What a version of Loft can count on in a database: its columns, and what rows have to keep to. */
export const shapeOf = Effect.fnUntraced(function* (schemas: ReadonlyArray<string>) {
  const sql = yield* SqlClient.SqlClient;
  const columns = yield* sql`
    SELECT n.nspname || '.' || c.relname AS "table", a.attname AS name, format_type(a.atttypid, a.atttypmod) AS type,
      NOT a.attnotnull OR a.atthasdef OR a.attidentity <> '' AS "isLeftOut", NOT a.attnotnull AS "isEmptied"
    FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = ANY(${schemas}) AND c.relkind IN ('r', 'p') AND a.attnum > 0 AND NOT a.attisdropped
    ORDER BY 1, a.attnum
  `.pipe(asColumns);
  const named = sql`
    array(SELECT a.attname::text FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attnum = ANY(o.keys) ORDER BY 1)
  `;
  const rules = yield* sql`
    SELECT n.nspname || '.' || c.relname AS "table", o.says, ${named} AS columns
    FROM (
      SELECT conrelid AS relid, pg_get_constraintdef(oid) AS says, conkey AS keys FROM pg_constraint WHERE contype <> 'n'
      UNION SELECT indrelid, regexp_replace(pg_get_indexdef(indexrelid), 'INDEX .* ON ', 'INDEX ON '), indkey::int2[]
      FROM pg_index WHERE indisunique
    ) o JOIN pg_class c ON c.oid = o.relid JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = ANY(${schemas}) ORDER BY 1, 2
  `.pipe(asRules);
  return { columns, rules };
});
export type Shape = Effect.Success<ReturnType<typeof shapeOf>>;

const nameOf = ({ table, name }: typeof Column.Type) => `${table}.${name}`;

/** What an older version that worked with the first would run into with the second, by the table and what is of it. */
export function brokenFor(before: Shape, after: Shape): ReadonlyArray<string> {
  const now = new Map(after.columns.map((column) => [nameOf(column), column]));
  const known = new Set(before.columns.map(nameOf));
  const tables = new Set(before.columns.map(({ table }) => table));
  const rules = new Set(before.rules.map(({ table, says }) => `${table} ${says}`));
  return [
    ...before.columns.flatMap((column) => {
      const name = nameOf(column);
      const same = now.get(name);
      if (same === undefined) {
        return [`${name} is gone`];
      }
      return [
        ...(same.type === column.type ? [] : [`${name} is ${same.type}, and was ${column.type}`]),
        ...(column.isLeftOut && !same.isLeftOut
          ? [`${name} may not be left out any more`]
          : column.isEmptied && !same.isEmptied
            ? [`${name} may not be empty any more`]
            : []),
      ];
    }),
    ...after.columns
      .filter((column) => tables.has(column.table) && !known.has(nameOf(column)) && !column.isLeftOut)
      .map((column) => `${nameOf(column)} has to be written, and an older version does not know it`),
    // One about a column that an older version does not know is kept by its default.
    ...after.rules
      .filter(
        ({ table, says, columns }) =>
          tables.has(table) &&
          !rules.has(`${table} ${says}`) &&
          columns.length > 0 &&
          columns.every((column) => known.has(`${table}.${column}`)),
      )
      .map(({ table, says }) => `${table} has a new rule: ${says}`),
  ];
}

const asLines = rows(Schema.Struct({ line: Schema.String }));
/**
 * All that is in the tables of schemas but the rows, a line for each: columns with their defaults, rules, indexes, triggers
 * and functions. Not those by which a server hears of changes, which it makes itself, and not in which order columns are.
 */
export const tablesOf = Effect.fnUntraced(function* (schemas: ReadonlyArray<string>) {
  const sql = yield* SqlClient.SqlClient;
  const lines = yield* sql`
    WITH tables AS (
      SELECT c.oid, n.nspname || '.' || c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = ANY(${schemas}) AND c.relkind = 'r'
    )
    SELECT format('%s.%s %s%s%s %s', t.name, a.attname, format_type(a.atttypid, a.atttypmod),
      CASE WHEN a.attnotnull THEN ' NOT NULL' ELSE '' END, a.attidentity, pg_get_expr(d.adbin, d.adrelid)) AS line
    FROM tables t JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum > 0 AND NOT a.attisdropped
      LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
    UNION ALL SELECT format('%s %s', t.name, pg_get_constraintdef(o.oid)) FROM tables t JOIN pg_constraint o ON o.conrelid = t.oid
    UNION ALL SELECT format('%s %s', t.name, pg_get_indexdef(i.indexrelid)) FROM tables t JOIN pg_index i ON i.indrelid = t.oid
    UNION ALL SELECT format('%s %s', t.name, pg_get_triggerdef(g.oid)) FROM tables t JOIN pg_trigger g ON g.tgrelid = t.oid
    WHERE NOT g.tgisinternal AND NOT starts_with(g.tgname, 'loft_tell_')
    UNION ALL SELECT pg_get_functiondef(p.oid) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = ANY(${schemas}) AND NOT starts_with(p.proname, 'loft_tell_')
  `.pipe(asLines);
  return lines.map(({ line }) => line).toSorted();
});
