import { compareMigrations } from "@loft/database/migrating";
import { rows } from "@loft/database/Store";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type { SqlError } from "effect/sql/SqlError";

/** A migration that ran is another one in this build. */
export class OtherTables extends Schema.TaggedError<OtherTables>()("OtherTables", { message: Schema.String }) {}

class Compared extends Schema.TaggedError<Compared>()("Compared", { found: Schema.Array(Schema.String) }) {}

/** Exists only within the transaction that makes it. */
const ASIDE = "loft_build";
/** The rest is only counted. */
const MOST_NAMED = 5;

const asSchemas = rows(Schema.Struct({ schema: Schema.String }));
const asThere = rows(Schema.Struct({ isThere: Schema.Boolean }));
const asColumns = rows(
  Schema.Struct({ table: Schema.String, name: Schema.String, type: Schema.String, canBeLeftOut: Schema.Boolean }),
);
const asRules = rows(
  Schema.Struct({ table: Schema.String, rule: Schema.String, columns: Schema.Array(Schema.NullOr(Schema.String)) }),
);

/** The tables of a schema, as whoever reads and writes them sees them. */
const tablesIn = Effect.fnUntraced(function* (schema: string) {
  const sql = yield* SqlClient.SqlClient;
  // Else what a table refers to is named with the schema, which is another one for each.
  yield* sql`SELECT set_config('search_path', ${schema}, true)`;
  const columns = yield* sql`
    SELECT c.relname AS "table", a.attname AS name,
      format_type(a.atttypid, a.atttypmod) || CASE WHEN a.attnotnull THEN ' NOT NULL' ELSE '' END AS type,
      a.atthasdef OR a.attidentity <> '' OR NOT a.attnotnull AS "canBeLeftOut"
    FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid
    WHERE c.relnamespace = ${schema}::regnamespace AND c.relkind = 'r' AND a.attnum > 0 AND NOT a.attisdropped
    ORDER BY c.relname, a.attnum
  `.pipe(asColumns);
  const rules = yield* sql`
    SELECT c.relname AS "table", pg_get_constraintdef(r.oid) AS rule,
      ARRAY(SELECT a.attname::text FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attnum = ANY(r.conkey)) AS columns
    FROM pg_constraint r JOIN pg_class c ON c.oid = r.conrelid
    WHERE c.relnamespace = ${schema}::regnamespace AND r.contype IN ('c', 'f', 'p', 'u', 'x')
    UNION ALL
    SELECT c.relname, regexp_replace(pg_get_indexdef(i.indexrelid), '^.* USING ', 'UNIQUE INDEX '),
      ARRAY(SELECT a.attname::text FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attnum = ANY(i.indkey))
    FROM pg_index i JOIN pg_class c ON c.oid = i.indrelid
    WHERE c.relnamespace = ${schema}::regnamespace AND i.indisunique
      AND NOT EXISTS (SELECT 1 FROM pg_constraint r WHERE r.conindid = i.indexrelid)
    ORDER BY 1, 2
  `.pipe(asRules);
  return { columns, rules };
});
type Tables = Effect.Success<ReturnType<typeof tablesIn>>;

const at = ({ table, name }: { readonly table: string; readonly name: string }): string => `${table}.${name}`;
const ruleOf = ({ table, rule }: Tables["rules"][number]): string => `${table}: ${rule}`;

/** Where the build could not work with what is there. What is there beside what it knows of is no matter to it. */
const differences = (build: Tables, there: Tables): ReadonlyArray<string> => {
  const known = new Map(build.columns.map((column) => [at(column), column]));
  const found = new Map(there.columns.map((column) => [at(column), column]));
  const tables = new Set(build.columns.map(({ table }) => table));
  const foundTables = new Set(there.columns.map(({ table }) => table));
  const [rules, foundRules] = [new Set(build.rules.map(ruleOf)), new Set(there.rules.map(ruleOf))];
  return [
    ...[...tables].filter((table) => !foundTables.has(table)).map((table) => `there is no ${table}`),
    ...build.columns
      .filter(({ table }) => foundTables.has(table))
      .flatMap((column) => {
        const other = found.get(at(column));
        return other === undefined
          ? [`there is no ${at(column)}`]
          : other.type !== column.type
            ? [`${at(column)} is ${other.type}, and not ${column.type}`]
            : column.canBeLeftOut && !other.canBeLeftOut
              ? [`${at(column)} has no default`]
              : [];
      }),
    ...there.columns
      .filter((column) => tables.has(column.table) && !known.has(at(column)) && !column.canBeLeftOut)
      .map((column) => `${at(column)} is needed, which the build does not know`),
    ...build.rules
      .filter((rule) => foundTables.has(rule.table) && !foundRules.has(ruleOf(rule)))
      .map((rule) => `there is no ${rule.rule} on ${rule.table}`),
    ...there.rules
      .filter(
        (rule) =>
          tables.has(rule.table) &&
          !rules.has(ruleOf(rule)) &&
          rule.columns.every((name) => name === null || known.has(at({ table: rule.table, name }))),
      )
      .map((rule) => `there is ${rule.rule} on ${rule.table}, which the build does not know`),
  ];
};

/**
 * Refuses a database whose tables are not those that this build would make. Migrations that ran are known only by their
 * numbers and names, and a build of an agent may have changed one. So it makes its tables beside those that are there,
 * looks at both, and leaves nothing behind.
 */
export const sameTables = Effect.fn("sameTables")(function* (
  table: string,
  migrations: Readonly<Record<string, Effect.Effect<void, SqlError, SqlClient.SqlClient>>>,
) {
  const sql = yield* SqlClient.SqlClient;
  const [marks] = yield* sql`SELECT to_regclass(${table}) IS NOT NULL AS "isThere"`.pipe(asThere);
  if (marks?.isThere !== true) {
    return;
  }
  const { ran } = yield* compareMigrations(table, Object.keys(migrations));
  const compared = Effect.gen(function* () {
    const [now] = yield* sql`SELECT current_schema() AS schema`.pipe(asSchemas);
    yield* sql`CREATE SCHEMA ${sql(ASIDE)}`;
    yield* sql`SELECT set_config('search_path', ${ASIDE}, true)`;
    for (const { id, name } of ran) {
      yield* migrations[`${String(id).padStart(4, "0")}_${name}`] ?? Effect.void;
    }
    const found = differences(yield* tablesIn(ASIDE), yield* tablesIn(now?.schema ?? "public"));
    // As a failure, a transaction is rolled back with it.
    return yield* new Compared({ found });
  });
  const found = yield* sql
    .withTransaction(compared)
    .pipe(Effect.catchTag("Compared", (all) => Effect.succeed(all.found)));
  if (found.length > 0) {
    const more = found.length > MOST_NAMED ? `; and ${found.length - MOST_NAMED} more` : "";
    return yield* new OtherTables({
      message: `This build has other tables than the database, whose migrations are not run again: ${found.slice(0, MOST_NAMED).join("; ")}${more}. Only a new migration can change them`,
    });
  }
  return undefined;
});
