// @module-tag database
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as PgliteClient from "@effect/sql-pglite/PgliteClient";
import { runMigrations } from "@loft/database/migrating";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as SqlClient from "effect/sql/SqlClient";
import { expect, it } from "@effect/vitest";

import { copyBefore } from "../src/database/copyBefore.ts";

const TABLE = "own_migrations";
/** Each makes a table of its name. */
const tables = (...keys: ReadonlyArray<string>) =>
  Object.fromEntries(
    keys.map((key) => [
      key,
      Effect.flatMap(SqlClient.SqlClient, (sql) => Effect.asVoid(sql`CREATE TABLE ${sql(key)} ()`)),
    ]),
  );
const there = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ name: string }>`
    SELECT table_name AS name FROM information_schema.tables WHERE table_name LIKE '0%' ORDER BY 1
  `;
  return rows.map(({ name }) => name);
});

/** A data folder, with what a server does there as it starts with these migrations, and the copies that it kept. */
const folder = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const dataDir = yield* fs.makeTempDirectoryScoped();
  const start = (...keys: ReadonlyArray<string>) =>
    Effect.andThen(copyBefore({ dataDir, table: TABLE, migrations: keys }), runMigrations(TABLE, tables(...keys))).pipe(
      Effect.provide(PgliteClient.layer({ dataDir: `${dataDir}/pglite` })),
    );
  /** As a plugin starts on the same database. */
  const startPlugin = (...keys: ReadonlyArray<string>) =>
    Effect.andThen(
      copyBefore({ dataDir, table: "plugin_migrations", migrations: keys, plugin: "tides" }),
      runMigrations("plugin_migrations", tables(...keys)),
    ).pipe(Effect.provide(PgliteClient.layer({ dataDir: `${dataDir}/pglite` })));
  /** As if all copies were made so long ago. */
  const age = Effect.fnUntraced(function* (minutes: number) {
    const at = (yield* Clock.currentTimeMillis) - minutes * 60_000;
    for (const name of yield* fs.readDirectory(`${dataDir}/backups`)) {
      yield* fs.utimes(`${dataDir}/backups/${name}`, new Date(at), new Date(at));
    }
  });
  const copies = Effect.orElseSucceed(fs.readDirectory(`${dataDir}/backups`), () => []);
  return { start, startPlugin, age, copies, read: (name: string) => fs.readFile(`${dataDir}/backups/${name}`) };
});

it.live(
  "keeps the database as it was before a migration, and no copy when there is nothing to migrate or to keep",
  () =>
    Effect.gen(function* () {
      const { start, copies, read } = yield* folder;
      yield* start("0001_One");
      yield* start("0001_One");
      expect(yield* copies).toEqual([]);

      yield* start("0001_One", "0003_Three");
      expect(yield* copies).toEqual(["pglite-0001.tar.gz"]);
      const copy = new Blob([new Uint8Array(yield* read("pglite-0001.tar.gz"))]);
      expect(yield* Effect.provide(there, PgliteClient.layer({ loadDataDir: copy }))).toEqual(["0001_One"]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live("keeps another copy before a late migration, beside that from before the last one", () =>
  Effect.gen(function* () {
    const { start, copies } = yield* folder;
    yield* start("0001_One");
    yield* start("0001_One", "0003_Three");
    yield* start("0001_One", "0002_Two", "0003_Three");
    expect(new Set(yield* copies)).toEqual(new Set(["pglite-0001.tar.gz", "pglite-0003-without-0002.tar.gz"]));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live("keeps one before what a plugin migrates, unless one was made just now in the same start", () =>
  Effect.gen(function* () {
    const { start, startPlugin, age, copies } = yield* folder;
    yield* start("0001_One");
    yield* startPlugin("0001_Tides");
    expect(yield* copies).toEqual([]);

    // Loft and the plugin both have something new.
    yield* start("0001_One", "0002_Two");
    yield* startPlugin("0001_Tides", "0002_More");
    expect(yield* copies).toEqual(["pglite-0001.tar.gz"]);

    yield* age(30);
    yield* startPlugin("0001_Tides", "0002_More", "0003_Most");
    expect(new Set(yield* copies)).toEqual(new Set(["pglite-0001.tar.gz", "pglite-tides-0002.tar.gz"]));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
