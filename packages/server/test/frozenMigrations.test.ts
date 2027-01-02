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
  yield* sql`INSERT INTO profiles (name,engine,model) VALUES ('Review','pi','provider/model')`;
  yield* sql`INSERT INTO zones (name, settings, created_at) VALUES
    ('Delayed', '{"failover": {"delaySeconds": 30, "maxFailoversPerTurn": 1}}', ${time}),
    ('Plain', '{"failover": {"maxFailoversPerTurn": 1}}', ${time})`;
  yield* sql`INSERT INTO skills (name,source,current,updated_at) VALUES ('review','{"_tag":"Own"}','{}',${time})`;
  yield* sql`INSERT INTO skill_files (skill,is_newer,path,executable,size,digest,content)
    VALUES ('review',false,'SKILL.md',false,4,'digest','read')`;
  return {
    left: Effect.map(
      sql`
        SELECT (SELECT count(*)::int FROM threads WHERE id = ${threadId}) AS threads,
          (SELECT speed FROM threads WHERE id = ${threadId}) AS speed,
          (SELECT pending_failover FROM threads WHERE id = ${threadId}) AS pending,
          (SELECT count(*)::int FROM push_devices WHERE session_id = ${session.id}::uuid) AS devices,
          (SELECT all_zones AND project_id IS NULL FROM profiles WHERE name = 'Review') AS profile,
          (SELECT all_zones AND project_id IS NULL FROM skills WHERE name = 'review') AS skill,
          (SELECT json_object_agg(name, settings->'failover'->'waitMinutes') FROM zones
            WHERE name IN ('Delayed', 'Plain')) AS waits,
          (SELECT convert_from(content,'UTF8') FROM skill_files WHERE skill = 'review') AS file
      `,
      ([found]) => found,
    ),
  };
});
/** The first of plugins that got tables only later: no database has them as `asBefore` says. */
const LATER: ReadonlySet<string> = new Set(["kubernetes/0001_Clusters", "problems/0001_Tables", "s3/0001_Connections"]);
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
    expect(old.left).toEqual({
      threads: 1,
      speed: "normal",
      pending: null,
      devices: 1,
      profile: true,
      skill: true,
      // A delay that somebody has set still ends with a switch.
      waits: { Delayed: 0, Plain: null },
      file: "read",
    });
  }),
);

it.live("keeps existing forwards, watches and revision contents when tightening plugin references", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const before = new Set([
      "chat/0001_Tables",
      "chat/0002_Reports",
      "chat/0003_Lines",
      "chat/0004_Unread",
      "coding/0001_Tables",
      "coding/0002_Marks",
      "coding/0003_Ends",
      "pi/0001_Tables",
    ]);
    yield* migrateAll((name) => name.startsWith("loft/") || before.has(name));
    const thread = yield* threadRow(sql);
    const time = yield* now;
    yield* sql`
      WITH tie AS (
        INSERT INTO plugin_chat.ties (connection_id, place, thread_id, last_id, last_at)
        VALUES ('bot', 'pier', ${thread}, 'one', ${time}) RETURNING id
      ), mark AS (
        INSERT INTO plugin_chat.marks (tie_id, message_id, author_id, made_at)
        SELECT id, 'one', 'anna', ${time} FROM tie RETURNING id
      )
      INSERT INTO plugin_chat.replies (thread_id, nth, state, made_at, forwards)
      SELECT ${thread}, 1, 'sent', ${time}, jsonb_build_array(id::text, '-1', id::text) FROM mark
    `;
    yield* sql`
      WITH account AS (
        INSERT INTO plugin_coding.accounts (kind, address, credential, person, created_at, name)
        VALUES ('fake', 'host', 'test', '{}', ${time}, 'me') RETURNING id, address
      )
      INSERT INTO plugin_coding.links (thread_id, account_id, address, repository, kind, number, by, created_at,
        stirred_at, hidden, watched, note, mark)
      SELECT ${thread}, id, address, repo, 'pull', 1, 'agent', ${time} + age, ${time}, hidden, NOT hidden, note, 'old'
      FROM account CROSS JOIN (VALUES ('Org/App', interval '0', true, NULL), ('org/app', interval '1 second', false, 'wait'))
        AS links(repo, age, hidden, note)
    `;
    yield* sql`INSERT INTO plugin_pi.sessions (id) VALUES ('old')`;
    yield* sql`INSERT INTO plugin_pi.documents VALUES ('old', 2, 'note', 1, 'key', 'session', 1, 0, NULL, '{}')`;
    yield* sql`
      INSERT INTO plugin_pi.document_revisions VALUES
        ('old', 1, 1, 'base', 1, '{"key": 1}'), ('old', 2, 1, 'base', 1, '{"key": 2}')
    `;

    yield* migrateAll(() => true);
    expect(yield* sql`SELECT repository, hidden, watched, passive, note, mark FROM plugin_coding.links`).toEqual([
      { repository: "Org/App", hidden: false, watched: true, passive: false, note: "wait", mark: null },
    ]);
    expect(yield* sql`SELECT nth::int FROM plugin_chat.reply_forwards ORDER BY nth`).toEqual([{ nth: 1 }, { nth: 3 }]);
    expect(yield* sql`SELECT content::text FROM plugin_pi.document_revisions`).toEqual([{ content: '{"key": 2}' }]);
    expect(yield* sql`SELECT content::text FROM plugin_pi.orphan_revisions`).toEqual([{ content: '{"key": 1}' }]);
    yield* sql`DELETE FROM plugin_pi.sessions WHERE id = 'old'`;
    expect(yield* sql`SELECT 1 FROM plugin_pi.orphan_revisions`).toEqual([]);
  }).pipe(Effect.provide(DatabaseTest)),
);
