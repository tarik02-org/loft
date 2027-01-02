// @module-tag database
import * as PgliteClient from "@effect/sql-pglite/PgliteClient";
import { runMigrations } from "@loft/database/migrating";
import { rows } from "@loft/database/Store";
import { DatabaseTest } from "@loft/database/testing/DatabaseTest";
import { now } from "@loft/database/time";
import { unwatched } from "@loft/database/unwatched";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { expect, layer } from "@effect/vitest";

import { migrations } from "../src/database/Database.ts";
import { threadRow } from "./support/loft/threadRow.ts";

const TABLE = "effect_sql_migrations";
const migrated = (isWanted: (name: string) => boolean) =>
  runMigrations(
    TABLE,
    unwatched(null, Object.fromEntries(Object.entries(migrations).filter(([name]) => isWanted(name)))),
  );
/** To what was before one of them, for rows as they were then. */
const before = (name: string) => migrated((one) => one < name);
const after = migrated(() => true);

const UUID = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[\da-f]{4}-[\da-f]{12}$/;
const json = (value: unknown) => JSON.stringify(value);
const capture = (title: string, more = {}) => ({
  title,
  source: null,
  url: null,
  text: title,
  attachmentIds: [],
  ...more,
});
const old = { captures: [capture("first"), capture("kept", { id: "own" }), capture("last")] };
const converted = {
  captures: [
    capture("first", { id: expect.stringMatching(UUID) }),
    capture("kept", { id: "own" }),
    capture("last", { id: expect.stringMatching(UUID) }),
  ],
};
const asIds = rows(Schema.Struct({ id: Schema.String }));

const pending = (profileId: string, target: string) => [{ pending: { id: "wait", target, profileId } }];

const DATABASES = [
  ["PostgreSQL", DatabaseTest],
  ["PGlite", PgliteClient.layer({})],
] as const;

for (const [name, database] of DATABASES) {
  layer(database, { excludeTestServices: true })(`captures without an ID in ${name}`, (it) => {
    it.effect("get one of their own wherever they are kept, and all else stays", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* before("0048_");
        const time = yield* now;
        const thread = yield* threadRow(sql);
        const heads = [
          { text: "as it was sent", ...old },
          { text: "what a call handed on", along: { ...old, citations: [] } },
          { text: "nothing came with it" },
          { text: "", toolCalls: [{ arguments: old }] },
        ];
        const question = { name: "One", question: "Which?", choices: [], several: false };
        const ask = { _tag: "Questions", questions: [question, { ...question, along: old }] };
        const outcome = { callId: "call", text: "Ended", along: old };

        yield* sql`
          WITH branch AS (
            INSERT INTO branches (thread_id, is_current, created_at, shown_at) VALUES (${thread}, true, ${time}, ${time}) RETURNING id
          )
          INSERT INTO items (branch_id, position, kind, head, created_at)
          SELECT branch.id, nth, 'User', head, ${time}
          FROM branch, jsonb_array_elements(${json(heads)}::text::jsonb) WITH ORDINALITY AS heads (head, nth)
        `;
        yield* sql`INSERT INTO thread_inbox (thread_id, message, created_at) VALUES
          (${thread}, ${json(heads[0])}::text::jsonb, ${time}), (${thread}, ${json(heads[1])}::text::jsonb, ${time}), (${thread}, NULL, ${time})`;
        yield* sql`INSERT INTO requests (thread_id, call_id, key, ask, created_at)
          VALUES (${thread}, 'call', 'key', ${json(ask)}::text::jsonb, ${time})`;
        yield* sql`INSERT INTO left_calls (thread_id, call_id, n, tool, input, left_at, outcome) VALUES
          (${thread}, 'call', 1, 'finish', '{}', ${time}, ${json(outcome)}), (${thread}, 'runs', 2, 'bash', '{}', ${time}, NULL)`;

        yield* after;

        const sent = [
          { text: "as it was sent", ...converted },
          { text: "what a call handed on", along: { ...converted, citations: [] } },
        ];
        expect(yield* sql`SELECT head FROM items ORDER BY position`).toEqual(
          [...sent, ...heads.slice(2)].map((head) => ({ head })),
        );
        expect(yield* sql`SELECT message FROM thread_inbox ORDER BY seq`).toEqual(
          [...sent, null].map((message) => ({ message })),
        );
        expect(yield* sql`SELECT ask FROM requests`).toEqual([
          { ask: { ...ask, questions: [question, { ...question, along: converted }] } },
        ]);
        expect(yield* sql`SELECT outcome::jsonb AS outcome FROM left_calls ORDER BY n`).toEqual([
          { outcome: { ...outcome, along: converted } },
          { outcome: null },
        ]);
        // A forward puts captures of several messages together.
        const [{ ids } = { ids: [] }] = yield* sql`
          SELECT array_agg(one->>'id') AS ids FROM items, jsonb_path_query(head, '$.**.captures[*] ? (@.id != "own")') AS one
        `.pipe(rows(Schema.Struct({ ids: Schema.Array(Schema.String) })));
        expect(new Set(ids).size).toBe(4);
      }),
    );
  });

  layer(database, { excludeTestServices: true })(`profiles that only name the next one in ${name}`, (it) => {
    it.effect("have all that came after them as targets, and threads that wait to switch still can", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* before("0049_");
        const add = Effect.fnUntraced(function* (
          profile: string,
          more: { readonly next?: unknown; readonly targets?: unknown } = {},
        ) {
          const [{ id } = { id: "" }] = yield* sql`
            INSERT INTO profiles (name, engine, model, next, targets) VALUES (${profile}, 'pi', ${`pier/${profile}`},
              ${more.next === undefined ? null : json(more.next)}::text::jsonb, ${more.targets === undefined ? null : json(more.targets)}::text::jsonb)
            RETURNING id::text
          `.pipe(asIds);
          return { profile: id };
        });
        const alone = yield* add("alone");
        const pool = yield* add("pool", { targets: ["quay/b", alone, "quay/a", "quay/b"], next: "quay/ignored" });
        const last = yield* add("last", { next: pool });
        const first = yield* add("first", { next: last });
        const single = yield* add("single", { targets: [], next: "quay/ignored" });
        yield* add("one", { next: "quay/a" });
        const round = yield* add("round", { next: alone });
        yield* sql`UPDATE profiles SET next = ${json(round)}::text::jsonb WHERE id = ${alone.profile}::uuid`;
        yield* add("itself", { next: "pier/itself" });
        yield* add("gone", { next: { profile: crypto.randomUUID() } });

        const waiting = Effect.fnUntraced(function* (profileId: string | null, target: string) {
          const thread = yield* threadRow(sql);
          yield* sql`UPDATE threads SET profile_id = ${first.profile}::uuid,
            pending_failover = ${json({ id: "wait", target, profileId })}::text::jsonb WHERE id = ${thread}::uuid`;
          return sql`SELECT pending_failover AS pending FROM threads WHERE id = ${thread}::uuid`;
        });
        const toNext = yield* waiting(last.profile, "pier/last");
        const toModel = yield* waiting(null, "quay/a");
        const toBackup = yield* waiting(single.profile, "pier/single");

        yield* after;

        const found = yield* sql`SELECT name, targets, strategy, next FROM profiles ORDER BY name`;
        expect(found).toEqual(
          [
            ["alone", [round]],
            ["first", [last, pool, "quay/b", alone, "quay/a"]],
            ["gone", null],
            ["itself", null],
            ["last", [pool, "quay/b", alone, "quay/a"]],
            ["one", ["quay/a"]],
            ["pool", ["quay/b", alone, "quay/a", "quay/b"], null],
            ["round", [alone]],
            ["single", [], null],
          ].map(([profile, targets, strategy = targets === null ? null : "failover"]) => ({
            name: profile,
            targets,
            strategy,
            next: null,
          })),
        );
        expect(yield* toNext).toEqual(pending(first.profile, "pier/last"));
        expect(yield* toModel).toEqual(pending(first.profile, "quay/a"));
        expect(yield* toBackup).toEqual(pending(single.profile, "pier/single"));
      }),
    );
  });
}
