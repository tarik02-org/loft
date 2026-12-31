// @module-tag database
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { runMigrations } from "@loft/database/migrating";
import { rows } from "@loft/database/Store";
import { inserted, query } from "@loft/database/statements";
import { DatabaseTest } from "@loft/database/testing/DatabaseTest";
import { now } from "@loft/database/time";
import { unwatched } from "@loft/database/unwatched";
import { schemaOf } from "@loft/plugin/server/Tables";
import type { Migrations } from "@loft/plugin/server/Tables";
import * as Effect from "effect/Effect";
import * as Digest from "effect/crypto/Digest";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Statement from "effect/sql/Statement";
import { expect, it } from "@effect/vitest";

import { migrations as ofLoft } from "../src/database/Database.ts";
import { FROZEN } from "./support/frozenMigrations.ts";
import { installedPlugins } from "./support/installed.ts";
import { threadRow } from "./support/loft/threadRow.ts";
import { tablesOf } from "./support/shape.ts";

// People have databases that these migrations have made, and none of them runs there again. So one that is in `FROZEN`
// stays as it is, and whatever changes a table is a migration of its own that comes behind it.

interface Owner {
  readonly name: string;
  readonly schema: string;
  /** Which has what ran. */
  readonly table: string;
  readonly migrations: Migrations;
}
const ALL: ReadonlyArray<Owner> = [
  { name: "loft", schema: "public", table: "effect_sql_migrations", migrations: ofLoft },
  ...installedPlugins.flatMap(({ id, tables }) =>
    tables === undefined
      ? []
      : [{ name: id, schema: schemaOf(id), table: `${schemaOf(id)}.migrations`, migrations: tables.migrations }],
  ),
];
const SCHEMAS = ALL.map(({ schema }) => schema);

/** As a server and its plugins do it as they start. */
const migrateAll = (isWanted: (name: string) => boolean) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    for (const { name, schema, table, migrations } of ALL) {
      yield* sql`CREATE SCHEMA IF NOT EXISTS ${sql(schema)}`;
      const wanted = Object.entries(migrations).filter(([key]) => isWanted(`${name}/${key}`));
      yield* runMigrations(table, unwatched(schema, Object.fromEntries(wanted)));
    }
  });

/** What each says to the database, in short. How it is written down is no matter. */
const saidByEach = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const digest = yield* Digest.Digest;
  const all: Record<string, string> = {};
  for (const { name, schema, migrations } of ALL) {
    yield* sql`CREATE SCHEMA IF NOT EXISTS ${sql(schema)}`;
    for (const [key, migration] of Object.entries(migrations).toSorted(([one], [other]) => (one < other ? -1 : 1))) {
      const said: Array<string> = [];
      yield* Effect.orDie(migration).pipe(
        Effect.provideService(Statement.CurrentTransformer, (statement) =>
          Effect.sync(() => {
            said.push(JSON.stringify(statement.compile()).replaceAll(/(?:\\n|\s)+/g, " "));
            return statement;
          }),
        ),
      );
      const whole = yield* digest.digestHex(Digest.sha256, new TextEncoder().encode(said.join("\n")));
      all[`${name}/${key}`] = whole.slice(0, 12);
    }
  }
  return all;
});

it.effect("stay as they were where they ran: what changes a table comes behind them", () =>
  Effect.gen(function* () {
    // One that is new is written down in `FROZEN` as this says it.
    expect(yield* saidByEach).toEqual(FROZEN);
  }).pipe(Effect.provide([DatabaseTest, NodeCrypto.layer])),
);

const asSessions = rows(Schema.Struct({ id: Schema.String }));
/** Something that is there already as a newer version comes. */
const someRows = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const time = yield* now;
  const threadId = yield* threadRow(sql);
  const session = yield* sql`
    INSERT INTO sessions (hash, address, user_agent, created_at, seen_at, expires_at)
    VALUES ('a hash', '127.0.0.1', 'phone', ${time}, ${time}, ${time} + interval '1 day') RETURNING id::text
  `.pipe(asSessions, inserted, query);
  yield* sql`
    INSERT INTO push_devices (session_id, endpoint, p256dh, auth, user_agent, origin, created_at)
    VALUES (${session.id}, 'https://push.example/1', '', '', 'phone', 'https://loft.example', ${time})
  `;
  return {
    left: Effect.map(
      sql`
        SELECT (SELECT count(*)::int FROM threads WHERE id = ${threadId}) AS threads,
          (SELECT speed FROM threads WHERE id = ${threadId}) AS speed,
          (SELECT count(*)::int FROM push_devices WHERE session_id = ${session.id}::uuid) AS devices
      `,
      ([found]) => found,
    ),
  };
});
/** The first of plugins that got tables only later: no database has them as `asBefore` says. */
const LATER: ReadonlySet<string> = new Set(["problems/0001_Tables", "s3/0001_Connections"]);
/** What databases still have that were made before anything was frozen. */
const asBefore = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // oxlint-disable-next-line loft/time-from-clock -- As these had it.
  yield* sql`
    DO $$
    DECLARE one record;
    BEGIN
      FOR one IN
        SELECT c.oid::regclass AS "table", a.attname AS "column"
        FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE (n.nspname = 'public' OR starts_with(n.nspname, 'plugin_')) AND c.relkind = 'r' AND a.attnotnull
          AND a.atttypid = 'timestamptz'::regtype AND a.attname IN ('created_at', 'seen_at', 'updated_at')
          AND c.relname NOT IN ('migrations', 'effect_sql_migrations')
      LOOP
        EXECUTE format('ALTER TABLE %s ALTER COLUMN %I SET DEFAULT now()', one."table", one."column");
      END LOOP;
    END
    $$
  `;
  yield* sql`
    CREATE FUNCTION loft_forget_devices() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN OLD; END $$
  `;
  yield* sql`
    CREATE TRIGGER forget_devices BEFORE DELETE ON sessions FOR EACH ROW EXECUTE FUNCTION loft_forget_devices()
  `;
});

it.live("bring a database that has rows to the same tables as a new one", () =>
  Effect.gen(function* () {
    const old = yield* Effect.gen(function* () {
      yield* migrateAll((name) => name.includes("/0001_") && !LATER.has(name));
      yield* asBefore;
      const { left } = yield* someRows;
      const before = yield* tablesOf(SCHEMAS);
      yield* migrateAll(() => true);
      return { before, tables: yield* tablesOf(SCHEMAS), left: yield* left };
    }).pipe(Effect.provide(DatabaseTest));
    const fresh = yield* Effect.andThen(
      migrateAll(() => true),
      tablesOf(SCHEMAS),
    ).pipe(Effect.provide(DatabaseTest));
    expect(old.before).not.toEqual(fresh);
    expect(old.tables).toEqual(fresh);
    expect(old.left).toEqual({ threads: 1, speed: "normal", devices: 1 });
  }),
);
