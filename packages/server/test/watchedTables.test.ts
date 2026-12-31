// @module-tag database
import { query } from "@loft/database/statements";
import { waitFor } from "@loft/domain/testing/waiting";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { expect, layer } from "@effect/vitest";

import { watchTables } from "../src/changes/watchedTables.ts";
import { MigratedDatabase } from "./support/loft/migratedDatabase.ts";

/** What the database has that tells of changes, each with when it was made. */
const telling = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  return yield* query(sql<{ name: string; made: string }>`
    SELECT tgrelid::regclass || ' ' || tgname AS name, xmin::text AS made FROM pg_trigger
    WHERE starts_with(tgname, 'loft_tell_')
    UNION ALL
    SELECT proname::text, xmin::text FROM pg_proc WHERE starts_with(proname, 'loft_tell_')
    ORDER BY name
  `);
});
const names = Effect.map(telling, (all) => all.map(({ name }) => name));
const forget = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* query(sql`DROP FUNCTION loft_tell_topic, loft_tell_row, loft_tell_thread CASCADE`);
});

layer(MigratedDatabase, { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("lets several servers start at the same time", () =>
    Effect.gen(function* () {
      yield* watchTables;
      const all = yield* names;
      expect(all.length).toBeGreaterThan(50);
      for (let round = 0; round < 5; round += 1) {
        yield* forget;
        yield* Effect.all(
          Array.from({ length: 6 }, () => watchTables),
          { concurrency: "unbounded" },
        );
        expect(yield* names).toEqual(all);
      }
    }),
  );

  it.effect("changes nothing at a start where all is as it is to be, and waits for nobody who writes", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* watchTables;
      const before = yield* telling;
      const [isWriting, mayEnd] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()];
      yield* sql`LOCK TABLE threads, projects IN ROW EXCLUSIVE MODE`.pipe(
        Effect.andThen(Deferred.succeed(isWriting, undefined)),
        Effect.andThen(Deferred.await(mayEnd)),
        sql.withTransaction,
        query,
        Effect.forkScoped,
      );
      yield* Deferred.await(isWriting);
      yield* watchTables.pipe(waitFor("the start beside one who writes"));
      yield* Deferred.succeed(mayEnd, undefined);
      expect(yield* telling).toEqual(before);
    }),
  );

  it.effect("puts right what another version has made otherwise", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* watchTables;
      const definition = Effect.map(
        query(sql<{ text: string }>`
          SELECT pg_get_triggerdef(oid) AS text FROM pg_trigger
          WHERE tgrelid = 'zones'::regclass AND tgname = 'loft_tell_values'
          UNION ALL SELECT prosrc FROM pg_proc WHERE proname = 'loft_tell_thread'
        `),
        (all) => all.map(({ text }) => text),
      );
      const before = yield* definition;
      yield* query(sql`
        CREATE OR REPLACE TRIGGER loft_tell_values AFTER UPDATE ON zones
        FOR EACH ROW EXECUTE FUNCTION loft_tell_topic('zones')
      `);
      yield* query(sql`
        CREATE OR REPLACE FUNCTION loft_tell_thread() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NULL; END $$
      `);
      expect(yield* definition).not.toEqual(before);
      yield* watchTables;
      expect(yield* definition).toEqual(before);
    }),
  );
});
