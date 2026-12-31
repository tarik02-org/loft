import * as PgliteClient from "@effect/sql-pglite/PgliteClient";
import { compareMigrations } from "@loft/database/migrating";
import { rows } from "@loft/database/Store";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { copiesIn } from "./oldCopies.ts";

const asThere = rows(Schema.Struct({ isThere: Schema.Boolean }));
/** The folder with the copies, in the data folder. */
export const COPIES = "backups";
/** A copy from so short before is of the same start: it is from before all that Loft and its plugins migrate in it. */
const SAME_START = Duration.toMillis(Duration.minutes(2));
const numbered = (id: number) => String(id).padStart(4, "0");

/**
 * Keeps a copy of a PGlite database that is about to be migrated: a migration may drop what a version before it would
 * need, and nobody makes backups of a folder. It is an archive of that folder. Of a PostgreSQL server there is none.
 */
export const copyBefore = Effect.fn("copyBefore")(function* (options: {
  readonly dataDir: string;
  /** Where the database says which migrations ran. */
  readonly table: string;
  /** The keys of all that there are. */
  readonly migrations: ReadonlyArray<string>;
  /** Whose tables they are, if not Loft's own. */
  readonly plugin?: string;
}) {
  const sql = yield* PgliteClient.PgliteClient;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const [table] = yield* sql`
    SELECT to_regclass(${options.table}) IS NOT NULL AS "isThere"
  `.pipe(asThere);
  if (table?.isThere !== true) {
    return;
  }
  const { ran, lacking } = yield* compareMigrations(options.table, options.migrations);
  const [last, next] = [ran.at(-1), lacking[0]];
  if (last === undefined || next === undefined) {
    return;
  }
  const folder = path.join(options.dataDir, COPIES);
  if (options.plugin !== undefined) {
    const from = (yield* Clock.currentTimeMillis) - SAME_START;
    if ((yield* copiesIn(folder)).some(({ at }) => at > from)) {
      return;
    }
  }
  // A late migration leaves the last number as it is, and must not take the place of the copy from before that one.
  const late = next.id < last.id ? `-without-${numbered(next.id)}` : "";
  const whose = options.plugin === undefined ? "" : `${options.plugin}-`;
  const file = path.join(folder, `pglite-${whose}${numbered(last.id)}${late}.tar.gz`);
  const dump = yield* sql.dumpDataDir("gzip");
  const bytes = new Uint8Array(yield* Effect.promise(() => dump.arrayBuffer()));
  yield* fs.makeDirectory(folder, { recursive: true, mode: 0o700 });
  // Under another name until it is whole.
  yield* fs.writeFile(`${file}.part`, bytes, { mode: 0o600 });
  yield* fs.rename(`${file}.part`, file);
  yield* Effect.logInfo("Kept a copy of the database, in backups of the data folder, before migrating it");
});
