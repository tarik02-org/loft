// @module-tag slow
// @module-tag database
import { query } from "@loft/database/statements";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import { expect, it } from "@effect/vitest";

import { LONGEST_START, makeSpawned } from "./support/loft/spawnedServer.ts";
import type { Process } from "./support/loft/spawnedServer.ts";

const SERVERS = 4;

/** As if no plugin had ever run there, and nothing had told of changes. */
const forget = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const schemas = yield* query(sql<{ name: string }>`
    SELECT nspname AS name FROM pg_namespace WHERE starts_with(nspname, 'plugin_') ORDER BY name
  `);
  for (const { name } of schemas) {
    yield* query(sql`DROP SCHEMA ${sql(name)} CASCADE`);
  }
  yield* query(sql`DROP FUNCTION loft_tell_topic, loft_tell_row, loft_tell_thread CASCADE`);
  return schemas.length;
});

/** The plugins that did not start there, which keep no server from starting. */
const brokenOf = ({ loft }: Process) =>
  loft["plugins.watch"]().pipe(
    Stream.map((all) => all.flatMap(({ id, state }) => (state._tag === "Broken" ? [`${id}: ${state.detail}`] : []))),
    Stream.runHead,
    Effect.map(Option.getOrThrow),
  );

const empty = Effect.gen(function* () {
  yield* forget;
  const sql = yield* SqlClient.SqlClient;
  yield* query(sql`DROP SCHEMA public CASCADE`);
  yield* query(sql`CREATE SCHEMA public`);
});

/** How many rows there are of what a server makes by itself. */
const rowsThere = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  return yield* query(sql`
    SELECT (SELECT count(*)::int FROM zones) AS zones, (SELECT count(*)::int FROM environments) AS environments,
      (SELECT count(*)::int FROM policies) AS policies, (SELECT count(*)::int FROM global_settings) AS settings,
      (SELECT count(*)::int FROM appearance) AS themes, (SELECT count(*)::int FROM own_tls) AS keys
  `);
});

it.live(
  "starts several servers at the same time on one database",
  () =>
    Effect.gen(function* () {
      const first = yield* makeSpawned();
      yield* first.start;
      const others = yield* Effect.all(Array.from({ length: SERVERS - 1 }, () => first.beside));
      const servers = [first, ...others];
      for (let round = 0; round < 2; round += 1) {
        yield* Effect.forEach(
          servers.filter(({ isRunning }) => isRunning()),
          ({ stop }) => stop,
          { concurrency: "unbounded" },
        );
        expect(yield* first.onDatabase(forget)).toBeGreaterThan(5);
        // One that does not start says why.
        yield* Effect.forEach(servers, ({ start }) => start, { concurrency: "unbounded" });
        expect(yield* Effect.forEach(servers, brokenOf)).toEqual(servers.map(() => []));
      }
      const seen = yield* Effect.forEach(servers, ({ loft }) => loft["zones.list"]());
      expect(new Set(seen.map((zones) => JSON.stringify(zones))).size).toBe(1);

      // And as on the first day, when all is made that a server needs.
      yield* Effect.forEach(servers, ({ stop }) => stop, { concurrency: "unbounded" });
      const made = yield* first.onDatabase(rowsThere);
      yield* first.onDatabase(empty);
      yield* Effect.forEach(servers, ({ start }) => start, { concurrency: "unbounded" });
      expect(yield* first.onDatabase(rowsThere)).toEqual(made);
      // Nobody has signed in there, who could be told of plugins.
      for (const { log } of servers) {
        expect(log()).not.toMatch(/duplicate key|concurrently updated/);
      }
    }).pipe(Effect.scoped),
  { tags: ["slow"], timeout: 4 * LONGEST_START },
);
