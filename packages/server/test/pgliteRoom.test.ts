// @module-tag database
import * as PgliteClient from "@effect/sql-pglite/PgliteClient";
import { passing, waitUntil } from "@loft/domain/testing/waiting";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import { expect, it } from "@effect/vitest";

import { keepRoom, makeRoom } from "../src/database/pgliteRoom.ts";

/** A thread that rests, and notes that take some room. */
const tables = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE threads (state text NOT NULL)`;
  yield* sql`INSERT INTO threads VALUES ('idle')`;
  yield* sql`CREATE TABLE notes (words text NOT NULL)`;
});
const becomes = (state: string) =>
  Effect.flatMap(SqlClient.SqlClient, (sql) => sql`UPDATE threads SET state = ${state}`);
/** Writes the notes and deletes them again. Answers with what their files take then. */
const comeAndGo = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO notes SELECT string_agg(md5((n * m)::text), '') FROM generate_series(1, 200) n, generate_series(1, 200) m GROUP BY n`;
  yield* sql`DELETE FROM notes`;
  const [found] = yield* sql<{ size: number }>`SELECT pg_total_relation_size('notes')::float8 AS size`;
  return found?.size ?? 0;
});
/** How often it was done. */
const times = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const [found] = yield* sql<{ count: number }>`
    SELECT vacuum_count::int AS count FROM pg_stat_user_tables WHERE relname = 'notes'
  `;
  return found?.count ?? 0;
});

it.effect("gives the room of what is gone to what comes, and waits while an agent works", () =>
  Effect.gen(function* () {
    yield* tables;
    const first = yield* comeAndGo;
    yield* becomes("running");
    const isDoneAtWork = yield* makeRoom();
    const grown = yield* comeAndGo;
    yield* becomes("idle");
    const isDone = yield* makeRoom();
    const again = yield* comeAndGo;
    expect([isDoneAtWork, isDone]).toEqual([false, true]);
    expect(grown).toBeGreaterThan(first * 1.8);
    // Beside what was there it takes nothing more, but for the maps of free room.
    expect(again).toBeLessThan(grown * 1.2);
  }).pipe(Effect.provide(PgliteClient.layer({}))),
);

it.effect("does so once a day, and as soon as no agent works", () =>
  Effect.gen(function* () {
    yield* tables;
    yield* keepRoom();
    const early = yield* Effect.andThen(TestClock.adjust("59 minutes"), times);
    yield* times.pipe(
      passing("1 minute"),
      waitUntil("the first time", (count) => count === 1),
    );
    yield* becomes("running");
    yield* TestClock.adjust("20 hours");
    const sameDay = yield* times;
    yield* Effect.repeat(Effect.andThen(TestClock.adjust("1 hour"), times), { times: 9 });
    const atWork = yield* times;
    yield* becomes("idle");
    yield* times.pipe(
      passing("1 minute"),
      waitUntil("the next one", (count) => count === 2),
    );
    expect([early, sameDay, atWork]).toEqual([0, 1, 1]);
  }).pipe(Effect.scoped, Effect.provide(PgliteClient.layer({}))),
);
