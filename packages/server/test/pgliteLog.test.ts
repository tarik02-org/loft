// @module-tag database
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as PgliteClient from "@effect/sql-pglite/PgliteClient";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as SqlClient from "effect/sql/SqlClient";
import { expect, it } from "@effect/vitest";

import { checkpointAfter, clearLog, START_PARAMS } from "../src/database/pgliteLog.ts";

/** How many files the log has. */
const files = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const [log] = yield* sql<{ count: number }>`
    SELECT count(*)::int AS count FROM pg_ls_waldir() WHERE name ~ '^[0-9A-F]{24}$'
  `;
  return log?.count;
});
/** Fills some files of the log, each with a row that says so. */
const fill = Effect.fnUntraced(function* (count: number) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE IF NOT EXISTS notes (n int)`;
  for (let n = 1; n <= count; n += 1) {
    yield* sql`INSERT INTO notes VALUES (${n})`;
    yield* sql`SELECT pg_switch_wal()`;
  }
});
const rowsThere = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  return (yield* sql`SELECT n FROM notes`).length;
});

it.live("clears a log that grew before anybody looked after it, and loses nothing", () =>
  Effect.gen(function* () {
    const dataDir = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
    // As a version before this left it.
    const before = yield* Effect.provide(Effect.andThen(fill(6), files), PgliteClient.layer({ dataDir }));
    const after = yield* Effect.andThen(clearLog(), Effect.all({ files, rows: rowsThere })).pipe(
      Effect.provide(PgliteClient.layer({ dataDir, startParams: START_PARAMS })),
    );
    const again = yield* Effect.provide(rowsThere, PgliteClient.layer({ dataDir, startParams: START_PARAMS }));
    expect(before).toBeGreaterThan(5);
    expect(after.files).toBeLessThanOrEqual(2);
    expect([after.rows, again]).toEqual([6, 6]);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live("makes a checkpoint once enough was written, and not before", () =>
  Effect.gen(function* () {
    const dataDir = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
    const seen = yield* Effect.gen(function* () {
      yield* clearLog();
      yield* fill(4);
      const early = yield* checkpointAfter(dataDir, 1024 ** 3, 0);
      const grown = yield* files;
      const due = yield* checkpointAfter(dataDir, 1, 0);
      return { early, grown, due, small: yield* files, rows: yield* rowsThere };
    }).pipe(Effect.provide(PgliteClient.layer({ dataDir, startParams: START_PARAMS })));
    expect(seen).toMatchObject({ early: false, due: true, rows: 4 });
    expect(seen.grown).toBeGreaterThan(3);
    expect(seen.small).toBeLessThanOrEqual(2);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
