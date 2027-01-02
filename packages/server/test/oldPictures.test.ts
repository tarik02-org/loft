// @module-tag database
import * as PgliteClient from "@effect/sql-pglite/PgliteClient";
import { makeEntryParts, StoredParts } from "@loft/database/entryParts";
import { runMigrations } from "@loft/database/migrating";
import { rows } from "@loft/database/Store";
import { DatabaseTest } from "@loft/database/testing/DatabaseTest";
import { claudePlugin } from "@loft/plugin-claude/server/plugin";
import { piPlugin } from "@loft/plugin-pi/server/plugin";
import { schemaOf } from "@loft/plugin/server/Tables";
import { passing, waitUntil } from "@loft/domain/testing/waiting";
import * as BinaryParts from "@loft/utils/BinaryParts";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import { expect, layer } from "@effect/vitest";

const PLUGINS = {
  claude: { plugin: claudePlugin, number: "n", line: "entry", type: "text", from: "0002_" },
  pi: { plugin: piPlugin, number: "id", line: "record", type: "json", from: "0003_" },
} as const;
const DATABASES = [
  ["PostgreSQL", DatabaseTest],
  ["PGlite", PgliteClient.layer({})],
] as const;

const asLines = rows(Schema.Struct({ line: Schema.String, parts: StoredParts }));
const asCounts = rows(Schema.Struct({ listed: Schema.Int, contents: Schema.Int }));

/** Brings the tables of a plugin up to date in two steps, with lines from before. Each has a picture of its own and one that all have. */
const updated = Effect.fnUntraced(function* (id: keyof typeof PLUGINS) {
  const sql = yield* SqlClient.SqlClient;
  const { from, plugin, ...names } = PLUGINS[id];
  const schema = schemaOf(plugin.id);
  const { migrations } = yield* Effect.fromNullishOr(plugin.tables);
  const migrated = (isWanted: (key: string) => boolean) =>
    runMigrations(
      `${schema}.migrations`,
      Object.fromEntries(Object.entries(migrations).filter(([key]) => isWanted(key))),
    );

  yield* sql`CREATE SCHEMA ${sql(schema)}`;
  yield* migrated((key) => key < from);
  yield* sql`INSERT INTO ${sql(`${schema}.sessions`)} (id) VALUES ('old')`;
  const shared = Base64.encode(globalThis.crypto.getRandomValues(new Uint8Array(30_000)));
  const lines = Array.from({ length: 3 }, (_, nth) =>
    JSON.stringify({
      text: "🖼".repeat(nth),
      pictures: [Base64.encode(globalThis.crypto.getRandomValues(new Uint8Array(20_000))), shared, shared],
    }),
  );
  for (const [nth, line] of [...lines, '{"text":"short"}'].entries()) {
    yield* id === "pi"
      ? sql`
          INSERT INTO plugin_pi.entries (session_id, id, conversation_id, commit_seq, record)
          VALUES ('old', ${nth}, 1, 1, ${line}::text::json)
        `
      : sql`INSERT INTO plugin_claude.entries (session_id, subpath, entry) VALUES ('old', '', ${line})`;
  }
  yield* migrated(() => true);

  const entryParts = makeEntryParts(sql, { schema, ...names });
  return {
    entryParts,
    lines: [...lines, '{"text":"short"}'],
    read: Effect.map(
      asLines(sql`
        SELECT e.${sql(names.line)}::text AS line, ${entryParts.read("e")} AS parts FROM ${sql(`${schema}.entries`)} e
        ORDER BY e.${sql(names.number)}
      `),
      (found) => ({
        stored: Math.max(...found.map(({ line }) => line.length)),
        lines: found.map(({ line, parts }) => BinaryParts.putBack(line, parts)),
      }),
    ),
    counts: Effect.map(
      asCounts(sql`
        SELECT (SELECT count(*)::int FROM ${sql(`${schema}.whole_entries`)}) AS listed,
          (SELECT count(*)::int FROM ${sql(`${schema}.contents`)}) AS contents
      `),
      ([found]) => found,
    ),
  };
});

for (const [name, database] of DATABASES) {
  layer(database)(`lines from before pictures were kept apart, in ${name}`, (it) => {
    it.effect.each(["claude", "pi"] as const)(
      "are listed by the migration of %s, and shortened a while after the start",
      (id) =>
        Effect.gen(function* () {
          const { counts, entryParts, lines, read } = yield* updated(id);
          const working = yield* Effect.forkChild(entryParts.shortenOld);
          yield* TestClock.adjust("34 minutes");
          expect(yield* counts).toEqual({ listed: 3, contents: 0 });
          expect((yield* read).lines).toEqual(lines);

          yield* TestClock.adjust("1 minute");
          yield* counts.pipe(
            passing("1 second"),
            waitUntil("all are shortened", (found) => found?.listed === 0),
          );
          yield* TestClock.adjust("1 second");
          yield* Fiber.join(working);
          expect(yield* counts).toEqual({ listed: 0, contents: 4 });
          const after = yield* read;
          expect(after.lines).toEqual(lines);
          expect(after.stored).toBeLessThan(100);
        }),
    );
  });
}
