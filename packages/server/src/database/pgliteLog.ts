import { PGlite } from "@electric-sql/pglite";
import { query } from "@loft/database/statements";
import { rows } from "@loft/database/Store";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

// PostgreSQL first writes each change into its log, in files of 16 MB, and a checkpoint makes those needless whose
// changes are in the tables. A server of its own does that every few minutes. PGlite has no process for it: its log
// grows until it is closed, and all files stay then, to be used again.

/** Deletes files of the log that are not needed any more, and does not keep them for later. */
export const START_PARAMS = [...PGlite.defaultStartParams, "-c", "wal_recycle=off"];

/** So much is written between two checkpoints at least. Each page that is changed after one is written whole. */
const MOST = 32 * 1024 * 1024;
const LOOK_AGAIN = "30 seconds";

const asCounts = rows(Schema.Struct({ count: Schema.Int }));
const asSizes = rows(Schema.Struct({ size: Schema.Finite }));

/** Has the disk keep what was written since: PGlite leaves that to the system, which may take half a minute. */
const syncSince = Effect.fnUntraced(function* (folder: string, since: number) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  for (const name of yield* fs.readDirectory(folder, { recursive: true })) {
    const file = path.join(folder, name);
    // One may be gone by now, as a table that was only for a moment. With any other trouble the disk may not have it.
    const found = yield* fs.stat(file).pipe(
      Effect.asSome,
      Effect.catchReason("PlatformError", "NotFound", () => Effect.succeedNone),
    );
    const isNew = Option.exists(
      found,
      ({ type, mtime }) => type === "File" && Option.exists(mtime, (at) => at.getTime() >= since),
    );
    if (isNew) {
      yield* Effect.scoped(Effect.flatMap(fs.open(file, { flag: "r+" }), (open) => open.sync)).pipe(
        Effect.asSome,
        Effect.catchReason("PlatformError", "NotFound", () => Effect.succeedNone),
      );
    }
  }
}, Effect.orDie);

/** A checkpoint, if so many bytes are in the log that need one. `folder` is that of the database. */
export const checkpointAfter = Effect.fn("checkpointAfter")(function* (folder: string, most: number, since: number) {
  const sql = yield* SqlClient.SqlClient;
  const [log] = yield* query(
    sql`
      SELECT pg_wal_lsn_diff(pg_current_wal_lsn(), redo_lsn)::float8 AS size FROM pg_control_checkpoint()
    `.pipe(asSizes),
  );
  if (log === undefined || log.size < most) {
    return false;
  }
  yield* query(sql`CHECKPOINT`);
  yield* syncSince(folder, since);
  return true;
});

/**
 * Leaves hardly anything of the log. Files that PGlite kept for later, before it was told not to, go only once they were
 * used, so all of them are passed.
 */
export const clearLog = Effect.fn("clearLog")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const [kept] = yield* query(
    sql`
      SELECT count(*)::int AS count FROM pg_ls_waldir()
      WHERE name ~ '^[0-9A-F]{24}$' AND name > pg_walfile_name(pg_current_wal_lsn())
    `.pipe(asCounts),
  );
  for (let left = kept?.count ?? 0; left > 0; left -= 1) {
    // It goes to the next file only from one that something is in.
    yield* query(sql`SELECT pg_logical_emit_message(false, 'loft', '')`);
    yield* query(sql`SELECT pg_switch_wal()`);
  }
  yield* query(sql`CHECKPOINT`);
});

/** Makes checkpoints for as long as the scope is open. */
export const keepLogSmall = Effect.fn("keepLogSmall")(function* (folder: string) {
  const last = yield* Ref.make(yield* Clock.currentTimeMillis);
  const look = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    if (yield* checkpointAfter(folder, MOST, yield* Ref.get(last))) {
      yield* Ref.set(last, now);
    }
  });
  yield* look.pipe(
    Effect.catchDefect((defect) => Effect.logError("The log of the database was not made smaller", { defect })),
    Effect.repeat(Schedule.spaced(LOOK_AGAIN)),
    Effect.forkScoped,
  );
});
