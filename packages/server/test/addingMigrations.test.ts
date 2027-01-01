// @module-tag database
import { DatabaseTest } from "@loft/database/testing/DatabaseTest";
import { schemaOf } from "@loft/plugin/server/Tables";
import type { Migrations } from "@loft/plugin/server/Tables";
import * as Effect from "effect/Effect";
import * as Record from "effect/Record";
import * as Migrator from "effect/sql/Migrator";
import * as SqlClient from "effect/sql/SqlClient";
import { expect, it } from "@effect/vitest";

import { migrations as ofLoft } from "../src/database/Database.ts";
import { installedPlugins } from "./support/installed.ts";
import { brokenFor, shapeOf } from "./support/shape.ts";

/**
 * What a migration took away or made stricter all the same, as `brokenFor` says it, and since which version of Loft
 * nothing reads or writes that any more. That version has to be out before the one with the migration.
 */
const UNUSED_SINCE: Readonly<Record<string, string>> = {
  "public.appearance.tool_calls is gone": "0.1.0-nightly.20261231",
  "public.appearance.thinking is gone": "0.1.0-nightly.20261231",
  "public.appearance.work_line is gone": "0.1.0-nightly.20261231",
  "public.machines.from_template has to be written, and an older version does not know it": "0.1.0-nightly.20261231",
};

const EXISTING_WRITERS = new Set([
  // Before 0030, MachineStoreLive already inserted spec into from_template, added in 0003.
  "public.machines.from_template may not be left out any more",
  // At 0004 the coding writer reused the first spelling and still had its conflict target.
  "plugin_coding.links has a new rule: CREATE UNIQUE INDEX ON plugin_coding.links USING btree (thread_id, address, lower(repository), kind, number)",
  // Pi already wrote a new document and its revisions together in batchStore.
  "plugin_pi.document_revisions has a new rule: FOREIGN KEY (session_id, document_id) REFERENCES plugin_pi.documents(session_id, id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED",
]);

const ofPlugins = installedPlugins.flatMap(({ id, tables }) =>
  tables === undefined ? [] : [{ schema: schemaOf(id), migrations: tables.migrations }],
);
const ALL: ReadonlyArray<{ readonly schema: string; readonly table?: string; readonly migrations: Migrations }> = [
  { schema: "public", table: "effect_sql_migrations", migrations: ofLoft },
  ...ofPlugins,
];

const run = (schema: string, migrations: Migrations, table = "migrations") =>
  Migrator.make({})({ loader: Migrator.fromRecord(migrations), table: `${schema}.${table}` });

it.live("checks each migration against its predecessor and the result against the baseline", () =>
  Effect.gen(function* () {
    const broken = yield* Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      for (const { schema, table, migrations } of ALL) {
        yield* sql`CREATE SCHEMA IF NOT EXISTS ${sql(schema)}`;
        const first = Object.entries(migrations).filter(([name]) => name.startsWith("0001_"));
        yield* run(schema, Object.fromEntries(first), table);
      }

      const schemas = ALL.map(({ schema }) => schema);
      const baseline = yield* shapeOf(schemas);
      const adjacent: Array<string> = [];
      const writers = new Set(EXISTING_WRITERS);
      let previous = baseline;

      for (const { schema, table, migrations } of ALL) {
        const checked = Record.map(migrations, (migration, name) =>
          Effect.gen(function* () {
            yield* migration;
            const after = yield* shapeOf(schemas);
            for (const change of brokenFor(previous, after)) {
              if (!writers.delete(change) && UNUSED_SINCE[change] === undefined) {
                adjacent.push(`${schema}/${name}: ${change}`);
              }
            }
            previous = after;
          }),
        );
        yield* run(schema, checked, table);
      }

      // Or a schema with another name would be looked for in vain.
      const found = new Set(baseline.columns.map(({ table }) => table.split(".")[0]));
      return {
        missing: schemas.filter((schema) => !found.has(schema)),
        adjacent,
        unmatchedWriters: [...writers],
        baseline: brokenFor(baseline, previous).filter(
          (change) => UNUSED_SINCE[change] === undefined && !EXISTING_WRITERS.has(change),
        ),
      };
    }).pipe(Effect.provide(DatabaseTest), Effect.scoped);

    expect(ofPlugins.length).toBeGreaterThan(10);
    expect(broken.missing).toEqual([]);
    expect(broken.adjacent).toEqual([]);
    expect(broken.unmatchedWriters).toEqual([]);
    expect(broken.baseline).toEqual([]);
  }),
);

it.live("notices what an older version would run into, and nothing that it need not know of", () =>
  Effect.gen(function* () {
    const broken = yield* Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`
      CREATE TABLE things (
        id integer PRIMARY KEY, name text, size integer NOT NULL DEFAULT 1, old text, tone text DEFAULT 'calm'
      )
    `;
      yield* sql`CREATE TABLE gone (id integer)`;
      const before = yield* shapeOf(["public"]);
      yield* sql`
      ALTER TABLE things
        ADD COLUMN note text,
        ADD COLUMN is_new boolean NOT NULL DEFAULT false,
        ADD COLUMN thing integer REFERENCES things,
        ADD CHECK (is_new OR note IS NULL)
    `;
      yield* sql`CREATE INDEX things_by_name ON things (name)`;
      yield* sql`CREATE TABLE others (id integer PRIMARY KEY, name text NOT NULL)`;
      const fine = brokenFor(before, yield* shapeOf(["public"]));
      yield* sql`DROP TABLE gone`;
      yield* sql`ALTER TABLE things RENAME COLUMN old TO older`;
      yield* sql`ALTER TABLE things ALTER COLUMN name SET NOT NULL, ALTER COLUMN size TYPE bigint, ADD CHECK (size > 0)`;
      yield* sql`ALTER TABLE things ALTER COLUMN tone SET NOT NULL, ADD COLUMN must text NOT NULL`;
      yield* sql`CREATE UNIQUE INDEX things_once ON things (name)`;
      return { fine, notFine: brokenFor(before, yield* shapeOf(["public"])) };
    }).pipe(Effect.provide(DatabaseTest), Effect.scoped);
    expect(broken.fine).toEqual([]);
    expect(broken.notFine).toEqual([
      "public.gone.id is gone",
      "public.things.name may not be left out any more",
      "public.things.size is bigint, and was integer",
      "public.things.old is gone",
      "public.things.tone may not be empty any more",
      "public.things.must has to be written, and an older version does not know it",
      "public.things has a new rule: CHECK ((size > 0))",
      "public.things has a new rule: CREATE UNIQUE INDEX ON public.things USING btree (name)",
    ]);
  }),
);
