// @module-tag database
import { runMigrations } from "@loft/database/migrating";
import * as ErrorText from "@loft/utils/ErrorText";
import { DatabaseTest } from "@loft/database/testing/DatabaseTest";
import { now as timeNow } from "@loft/database/time";
import { unwatched } from "@loft/database/unwatched";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { expect, it } from "@effect/vitest";

import { watchTopics } from "../src/changes/watchedTables.ts";
import TakesAndMakes from "../src/database/migrations/0011_TakesAndMakes.ts";
import ViewOfThreads from "../src/database/migrations/0025_ViewOfThreads.ts";
import { migrate, migrations } from "../src/database/Database.ts";
import { MakingRoom } from "../src/environments/MakingRoom.ts";
import { installedPlugins } from "./support/installed.ts";
import { threadRow } from "./support/loft/threadRow.ts";

const watched = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE FUNCTION loft_tell_topic() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NULL; END $$
  `;
  yield* watchTopics({ all: { zones: [] } }, "public");
});
const triggers = Effect.flatMap(
  SqlClient.SqlClient,
  (sql) => sql<{ oid: string; name: string }>`
    SELECT oid::text, tgname AS name FROM pg_trigger WHERE starts_with(tgname, 'loft_tell_') ORDER BY tgname
  `,
);
const telling = Effect.map(triggers, (all) => all.map(({ name }) => name));
const oids = Effect.map(triggers, (all) => all.map(({ oid }) => oid));

it.live("changes tables that a server has watched before", () =>
  Effect.gen(function* () {
    const seen = yield* Effect.gen(function* () {
      yield* migrate;
      const sql = yield* SqlClient.SqlClient;
      yield* watched;
      // PostgreSQL refuses this while a trigger looks at the column.
      const Next = Effect.asVoid(sql`ALTER TABLE zones ALTER COLUMN name TYPE varchar`);
      yield* runMigrations("next_migrations", unwatched(null, { "0001_Next": Next }));
      const [column] = yield* sql`
      SELECT data_type AS type FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'zones' AND column_name = 'name'
    `;
      return { ...column, tells: yield* telling };
    }).pipe(Effect.provide(DatabaseTest), Effect.scoped);
    // A server that goes on beside it still hears of changes there.
    expect(seen).toEqual({ type: "character varying", tells: ["loft_tell_rows", "loft_tell_values"] });
  }),
);

it.live("leaves what a server hears by alone where it is not in the way", () =>
  Effect.gen(function* () {
    const seen = yield* Effect.gen(function* () {
      yield* migrate;
      const sql = yield* SqlClient.SqlClient;
      yield* watched;
      const before = yield* oids;
      const Next = Effect.asVoid(sql`ALTER TABLE zones ADD COLUMN note text`);
      yield* runMigrations("next_migrations", unwatched(null, { "0001_Next": Next }));
      return { before, after: yield* oids };
    }).pipe(Effect.provide(DatabaseTest), Effect.scoped);
    expect(seen.before).toHaveLength(2);
    expect(seen.after).toEqual(seen.before);
  }),
);

it.live("keeps what a person has said of images, now that a model takes and makes several things", () =>
  Effect.gen(function* () {
    const said = yield* Effect.gen(function* () {
      yield* migrate;
      const sql = yield* SqlClient.SqlClient;
      yield* sql`
        INSERT INTO provider_models (provider, model, own)
        VALUES ('a', 'blind', '{"images": false, "name": "Blind"}'), ('a', 'other', '{"isOffered": true}'),
          ('a', 'sees', '{"images": true}')
      `;
      yield* TakesAndMakes;
      const rows = yield* sql<{ own: unknown }>`SELECT own FROM provider_models ORDER BY model`;
      return rows.map(({ own }) => own);
    }).pipe(Effect.provide(DatabaseTest), Effect.scoped);
    expect(said).toEqual([{ name: "Blind", takes: ["text"] }, { isOffered: true }, { takes: ["text", "image"] }]);
  }),
);

it.live("keeps how a person wanted threads to look, and says nothing for who never chose", () =>
  Effect.gen(function* () {
    const said = yield* Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const before = Object.fromEntries(Object.entries(migrations).filter(([key]) => key < "0025_"));
      yield* runMigrations("effect_sql_migrations", unwatched(null, before));
      const settings = Effect.map(
        sql<{ settings: unknown }>`SELECT settings FROM global_settings`,
        ([row]) => row?.settings,
      );
      yield* sql`UPDATE global_settings SET settings = '{"instructions": "Be brief."}'`;
      yield* ViewOfThreads;
      const usual = yield* settings;
      yield* sql`UPDATE appearance SET tool_calls = 'each', thinking = 'hidden', work_line = 'below'`;
      yield* ViewOfThreads;
      return { usual, chosen: yield* settings };
    }).pipe(Effect.provide(DatabaseTest), Effect.scoped);
    expect(said).toEqual({
      usual: { instructions: "Be brief." },
      chosen: {
        instructions: "Be brief.",
        view: { isTogether: false, folds: false, "shows.thinking": false, line: "below" },
      },
    });
  }),
);

const asRoom = Schema.decodeUnknownEffect(MakingRoom);
it.live("goes on with the room that is made at a server, and ends a pause that was for nothing", () =>
  Effect.gen(function* () {
    const environment = "6f0c7a2e-5a0e-4a57-9a39-0f6f7e1c5b11";
    const room = {
      since: 1,
      until: null,
      archived: 9,
      bytes: 30,
      stuck: null,
      going: null,
      endedAt: 2,
      tried: { free: 15, archived: 3, bytes: 10 },
      failed: [environment],
      failures: 0,
      failure: null,
      toldAt: 3,
    };
    const before = [
      { ...room, provider: "archiving", going: { id: environment, bytes: 10 } },
      { ...room, provider: "failed", stuck: { why: "failed", detail: "It's full", at: 2, again: 9 } },
      { ...room, provider: "idle", until: 4 },
      { ...room, provider: "vain", stuck: { why: "vain", detail: null, at: 2, again: 9 } },
    ];
    const after = yield* Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { "0050_RoomTaken": RoomTaken, ...earlier } = migrations;
      yield* runMigrations("effect_sql_migrations", unwatched(null, earlier));
      for (const one of before) {
        yield* sql`INSERT INTO making_room (provider, state) VALUES (${one.provider}, ${JSON.stringify(one)}::text::jsonb)`;
      }
      yield* RoomTaken;
      const found = yield* sql<{ state: unknown }>`SELECT state FROM making_room ORDER BY provider`;
      return yield* Effect.forEach(found, ({ state }) => asRoom(state));
    }).pipe(Effect.provide(DatabaseTest), Effect.scoped);

    const tried = { free: 0, taken: 0, archived: 0, bytes: 0 };
    const [archiving, failed, idle, vain] = before.map((one) => Object.assign({}, one, { tried }));
    expect(after).toEqual([
      { ...archiving, _tag: "Archiving" },
      { ...failed, _tag: "Stuck" },
      { ...idle, _tag: "Idle" },
      { ...vain, _tag: "Stuck", stuck: { why: "vain", detail: null, at: 2, again: 0 } },
    ]);
  }),
);

it.live("leaves threads the environments of others that they have worked in, until each says otherwise", () =>
  Effect.gen(function* () {
    const seen = yield* Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const key = "0014_EnvironmentsStay";
      const { [key]: EnvironmentsStay, ...before } = migrations;
      yield* runMigrations("effect_sql_migrations", unwatched(null, before));
      const [root, child, beside, alone] = [
        yield* threadRow(sql),
        yield* threadRow(sql),
        yield* threadRow(sql),
        yield* threadRow(sql),
      ];
      yield* sql`UPDATE threads SET started_by = ${root}::uuid WHERE id = ${child}::uuid`;
      yield* sql`
        UPDATE threads SET started_by = ${child}::uuid,
          project_id = (SELECT project_id FROM threads WHERE id = ${child}::uuid)
        WHERE id = ${beside}::uuid
      `;
      const [environment] = yield* sql<{ id: string }>`
        INSERT INTO environments (name, target) VALUES ('nimbus', '{"_tag":"Local"}') RETURNING id::text
      `;
      yield* sql`
        INSERT INTO project_environments (project_id, environment_id)
        SELECT project_id, ${environment?.id ?? ""}::uuid FROM threads WHERE id = ${root}::uuid
      `;
      yield* sql`
        INSERT INTO thread_equipment (thread_id, ref, is_here, by) VALUES
          (${root}::uuid, 'env/box', true, 'agent'), (${root}::uuid, 'env/cube', true, 'person'),
          (${root}::uuid, 'mcp/grafana', true, 'person'), (${child}::uuid, 'env/cube', false, 'person')
      `;
      yield* runMigrations("effect_sql_migrations", unwatched(null, { ...before, [key]: EnvironmentsStay }));
      const words = yield* sql<{ thread: string; ref: string; here: boolean; by: string }>`
        SELECT thread_id::text AS thread, ref, is_here AS here, by FROM thread_equipment ORDER BY ref
      `;
      const of = (id: string) =>
        words.flatMap(({ thread, ref, here, by }) => (thread === id ? [`${ref} ${here ? by : "away"}`] : []));
      return { root: of(root), child: of(child), beside: of(beside), alone: of(alone) };
    }).pipe(Effect.provide(DatabaseTest), Effect.scoped);
    expect(seen).toEqual({
      root: ["env/box agent", "env/cube person", "mcp/grafana person"],
      child: ["env/box agent", "env/cube away", "env/nimbus person"],
      // It has them from the one beside it.
      beside: [],
      alone: [],
    });
  }),
);

it.live("does not settle a thread by what its work had come to before a person last wrote in its project", () =>
  Effect.gen(function* () {
    const seen = yield* Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const key = "0021_ThreadsSettle";
      const { [key]: ThreadsSettle, ...before } = migrations;
      yield* runMigrations("effect_sql_migrations", unwatched(null, before));
      const [written, quiet] = [yield* threadRow(sql), yield* threadRow(sql)];
      yield* sql`
        UPDATE projects SET reopened_at = '2026-12-30T12:00:00Z'
        WHERE id = (SELECT project_id FROM threads WHERE id = ${written}::uuid)
      `;
      yield* runMigrations("effect_sql_migrations", unwatched(null, { ...before, [key]: ThreadsSettle }));
      const all = yield* sql<{ id: string; at: string | null }>`
        SELECT id::text, (extract(epoch FROM reopened_at) * 1000)::text AS at FROM threads
      `;
      const of = (id: string) => all.find((one) => one.id === id)?.at;
      return { written: Number(of(written)), quiet: of(quiet) };
    }).pipe(Effect.provide(DatabaseTest), Effect.scoped);
    expect(seen).toEqual({ written: Date.UTC(2026, 11, 30, 12), quiet: null });
  }),
);

it.live("drops old appearance columns and backfills machines.from_template before making it required", () =>
  Effect.gen(function* () {
    const seen = yield* Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const before = Object.fromEntries(Object.entries(migrations).filter(([key]) => key < "0029_"));
      yield* runMigrations("effect_sql_migrations", unwatched(null, before));

      const [legacyEnv] = yield* sql<{ id: string }>`
        INSERT INTO environments (name, target) VALUES ('old-box', '{"_tag":"Made","templateId":"t"}') RETURNING id::text
      `;
      const [resizedEnv] = yield* sql<{ id: string }>`
        INSERT INTO environments (name, target) VALUES ('resized-box', '{"_tag":"Made","templateId":"t"}') RETURNING id::text
      `;
      const specOld =
        '{"provider":"p","image":"node:24","cpus":2,"memoryMb":4096,"setup":"","folders":["~/work"],"retention":{}}';
      const specResized =
        '{"provider":"p","image":"node:24","cpus":4,"memoryMb":8192,"setup":"","folders":["~/work"],"retention":{}}';
      const now = "2026-12-31T00:00:00Z";
      yield* sql`
        INSERT INTO machines (environment_id, spec, from_template, kept, created_at, since, last_active_at) VALUES
          (${legacyEnv?.id ?? ""}::uuid, ${specOld}::jsonb, NULL, false, ${now}, ${now}, ${now}),
          (${resizedEnv?.id ?? ""}::uuid, ${specResized}::jsonb, ${specOld}::jsonb, false, ${now}, ${now}, ${now})
      `;

      yield* migrate;

      const dropped = yield* sql<{ name: string }>`
        SELECT column_name AS name FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'appearance'
          AND column_name IN ('tool_calls', 'thinking', 'work_line')
      `;
      const machines = yield* sql<{ name: string; spec: { cpus: number }; fromTemplate: { cpus: number } }>`
        SELECT e.name, m.spec, m.from_template AS "fromTemplate"
        FROM machines m JOIN environments e ON e.id = m.environment_id
        ORDER BY e.name
      `;
      const nullUpdate = yield* Effect.flip(
        sql`UPDATE machines SET from_template = NULL WHERE environment_id = ${legacyEnv?.id ?? ""}::uuid`,
      );
      const pgError = ErrorText.causesOf(nullUpdate).find(
        (cause): cause is Error & { readonly code?: string; readonly table?: string; readonly column?: string } =>
          "code" in cause,
      );
      return {
        dropped,
        machines,
        nullViolation: { code: pgError?.code, table: pgError?.table, column: pgError?.column },
      };
    }).pipe(Effect.provide(DatabaseTest), Effect.scoped);

    expect(seen.dropped).toEqual([]);
    expect(seen.machines).toEqual([
      {
        name: "old-box",
        spec: expect.objectContaining({ cpus: 2 }),
        fromTemplate: expect.objectContaining({ cpus: 2 }),
      },
      {
        name: "resized-box",
        spec: expect.objectContaining({ cpus: 4 }),
        fromTemplate: expect.objectContaining({ cpus: 2 }),
      },
    ]);
    expect(seen.nullViolation).toEqual({ code: "23502", table: "machines", column: "from_template" });
  }),
);

const atOnce = (number?: number) => (number === undefined ? "{}" : `{"machines": {"atOnce": ${number}}}`);

it.live("lets as many sandboxes be awake on each server as could be before, where a person had said a number", () =>
  Effect.gen(function* () {
    const ofMicrosandbox = installedPlugins.find(({ id }) => id === "microsandbox")?.tables?.migrations ?? {};
    const awakeBy = (said: { readonly everywhere?: number; readonly zone?: number; readonly project?: number }) =>
      Effect.gen(function* () {
        yield* migrate;
        const sql = yield* SqlClient.SqlClient;
        const time = yield* timeNow;
        yield* sql`CREATE SCHEMA plugin_microsandbox`;
        for (const [name, migration] of Object.entries(ofMicrosandbox)) {
          yield* name < "0006_" ? migration : Effect.void;
        }
        yield* sql`
          INSERT INTO plugin_microsandbox.programs (key, name, version, created_at, seen_at)
          VALUES ('a', 'nimbus', '1', ${time}, ${time}), ('b', 'cirrus', '1', ${time}, ${time})
        `;
        yield* sql`UPDATE global_settings SET settings = ${atOnce(said.everywhere)}::text::jsonb`;
        yield* sql`UPDATE zones SET settings = ${atOnce(said.zone)}::text::jsonb`;
        yield* sql`
          INSERT INTO projects (name, zone_id, settings, created_at, touched_at)
          SELECT 'Pier', id, ${atOnce(said.project)}::text::jsonb, ${time}, ${time} FROM zones
        `;
        yield* ofMicrosandbox["0006_AwakeBefore"] ?? Effect.die("It is gone");
        const rows = yield* sql<{ awake: number | null }>`
          SELECT together_awake AS awake FROM plugin_microsandbox.programs ORDER BY key
        `;
        const [zone] = yield* sql`SELECT settings FROM zones`;
        expect(zone).toEqual({ settings: said.zone === undefined ? {} : { machines: { atOnce: said.zone } } });
        return rows.map(({ awake }) => awake);
      }).pipe(Effect.provide(DatabaseTest), Effect.scoped);
    expect(yield* awakeBy({ everywhere: 8, zone: 2 })).toEqual([8, 8]);
    // A narrower place went past what was said for everywhere.
    expect(yield* awakeBy({ everywhere: 3, project: 10 })).toEqual([10, 10]);
    expect(yield* awakeBy({ project: 10 })).toEqual([null, null]);
  }),
);
