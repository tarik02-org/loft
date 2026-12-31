import { makeFitting, rows, uuid, uuids } from "@loft/database/Store";
import { databaseNow, now } from "@loft/database/time";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import { FileRow, StoredFileStore } from "./StoredFileStore.ts";
import { StoredFileId } from "./StoredFiles.ts";

const asFiles = rows(FileRow);
const asIds = rows(Schema.Struct({ id: StoredFileId }));
const asHeld = rows(Schema.Struct({ ...FileRow.fields, isGoing: Schema.Boolean }));
/** So many are taken at once. */
const SOME = 50;

export const makeStoredFileStore = Effect.fn("makeStoredFileStore")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const fitting = (yield* makeFitting)("stored_files", FileRow);

  const columns = sql`id::text, storage_id::text AS storage, also_in::text AS "alsoIn", key, size::float8 AS size`;
  /** Whether it is on its way to where it has bytes too. */
  const isGoing = sql`
    EXISTS (
      SELECT 1 FROM storages s
      WHERE s.id = stored_files.storage_id AND s.moves_to = stored_files.also_in AND s.move_problem IS NULL
    )
  `;
  const files = (condition: Statement.Fragment) => sql`SELECT ${columns} FROM stored_files WHERE ${condition}`;
  const before = (time: Statement.Fragment, after: Duration.Duration) =>
    sql`${time} - ${Duration.toSeconds(after)}::float8 * interval '1 second'`;

  return StoredFileStore.of({
    all: asFiles(files(sql`true`)),
    get: (id) => Effect.map(asFiles(files(sql`id = ${uuid(id)}`)), ([file]) => file),
    add: Effect.fn("StoredFileStore.add")(function* ({ id, storage, key }) {
      yield* sql`INSERT INTO stored_files (id, storage_id, key, used_at) VALUES (${id}, ${storage}, ${key}, ${yield* now})`;
    }),
    grow: Effect.fn("StoredFileStore.grow")(function* (id, size) {
      yield* sql`UPDATE stored_files SET size = greatest(size, ${size}), used_at = ${yield* now} WHERE id = ${uuid(id)}`;
    }),
    findLike: Effect.fn("StoredFileStore.findLike")(function* (fingerprint, storage) {
      // Its time is what keeps it from being swept away before somebody refers to it.
      const [like] = yield* sql`
        UPDATE stored_files SET used_at = ${yield* now}
        WHERE fingerprint = ${fingerprint} AND storage_id = ${uuid(storage)}
        RETURNING id::text
      `.pipe(asIds);
      return like?.id;
    }),
    settle: (id, fingerprint) =>
      Effect.flatMap(now, (time) =>
        sql`UPDATE stored_files SET fingerprint = ${fingerprint}, used_at = ${time} WHERE id = ${uuid(id)}`.pipe(
          Effect.as(true),
          Effect.catchIf(
            ({ reason }) => reason._tag === "UniqueViolation",
            () => Effect.succeed(false),
          ),
        ),
      ),
    hideUnused: Effect.fn("StoredFileStore.hideUnused")(function* (after) {
      const time = yield* now;
      // The row is looked at again once it is free, so one that was found again just now stays.
      yield* sql`
        UPDATE stored_files f SET fingerprint = NULL
        WHERE f.fingerprint IS NOT NULL AND f.used_at < ${before(time, after)}
          AND NOT EXISTS (SELECT 1 FROM attachments a WHERE a.file_id = f.id)
          AND NOT EXISTS (SELECT 1 FROM uploads u WHERE u.file_id = f.id)
      `;
    }),
    hidden: (after) =>
      Effect.flatMap(now, (time) =>
        fitting(
          files(sql`
            fingerprint IS NULL AND used_at < ${before(time, after)}
            AND NOT EXISTS (SELECT 1 FROM uploads u WHERE u.file_id = stored_files.id)
          `),
        ),
      ),
    remove: Effect.fn("StoredFileStore.remove")(function* (id) {
      yield* sql`DELETE FROM stored_files WHERE id = ${uuid(id)}`;
    }),
    wholeIn: (storage, but) =>
      asFiles(
        files(sql`
          storage_id = ${uuid(storage)} AND fingerprint IS NOT NULL AND id <> ALL(${uuids(but)}::text[]::uuid[])
          LIMIT ${SOME}
        `),
      ),
    mark: (id, { from, to }) =>
      sql`
        UPDATE stored_files SET also_in = ${uuid(to)}
        WHERE id = ${uuid(id)} AND storage_id = ${uuid(from)} AND (also_in IS NULL OR also_in = ${uuid(to)})
        RETURNING id::text
      `.pipe(
        asIds,
        Effect.map(({ length }) => length > 0),
      ),
    moveTo: (id, { from, to, run }, isSamePlace) =>
      sql`
        UPDATE stored_files SET storage_id = ${uuid(to)}, also_in = ${isSamePlace ? sql`NULL` : uuid(from)}
        WHERE id = ${uuid(id)} AND storage_id = ${uuid(from)} AND fingerprint IS NOT NULL
          AND ${isSamePlace ? sql`true` : sql`also_in = ${uuid(to)}`}
          AND EXISTS (
            SELECT 1 FROM storages WHERE id = ${uuid(from)} AND moves_to = ${uuid(to)} AND move_problem IS NULL
              AND move_run = ${uuid(run)} AND held_until > ${databaseNow}
          )
        RETURNING id::text
      `.pipe(
        asIds,
        Effect.map(({ length }) => (length > 0 ? ("Moved" as const) : ("NoMore" as const))),
        Effect.catchIf(
          ({ reason }) => reason._tag === "UniqueViolation",
          () => Effect.succeed("Like" as const),
        ),
      ),
    join: Effect.fn("StoredFileStore.join")(function* (id, storage, after) {
      const time = yield* now;
      // Its like is not swept away meanwhile.
      const [like] = yield* sql`
        UPDATE stored_files SET used_at = ${time}
        WHERE storage_id = ${uuid(storage)} AND fingerprint = (
          SELECT fingerprint FROM stored_files WHERE id = ${uuid(id)}
        ) RETURNING id::text
      `.pipe(asIds);
      if (like === undefined || like.id === id) {
        return false;
      }
      const [hidden] = yield* sql`
        UPDATE stored_files SET fingerprint = NULL
        WHERE id = ${uuid(id)} AND fingerprint IS NOT NULL AND used_at < ${before(time, after)} RETURNING id::text
      `.pipe(asIds);
      if (hidden !== undefined) {
        yield* sql`UPDATE attachments SET file_id = ${uuid(like.id)} WHERE file_id = ${uuid(id)}`;
      }
      return hidden !== undefined;
    }, sql.withTransaction),
    strewn: (storage) =>
      Effect.map(
        asIds(sql`
          SELECT id::text FROM stored_files
          WHERE ${storage === undefined ? sql`also_in IS NOT NULL` : sql`also_in = ${uuid(storage)}`} AND NOT ${isGoing}
        `),
        (all) => all.map(({ id }) => id),
      ),
    held: (id) =>
      Effect.map(
        asHeld(sql`
          SELECT ${columns}, ${isGoing} AS "isGoing" FROM stored_files WHERE id = ${uuid(id)} FOR UPDATE OF stored_files
        `),
        ([file]) => file,
      ),
    unmark: Effect.fn("StoredFileStore.unmark")(function* (id) {
      yield* sql`UPDATE stored_files SET also_in = NULL WHERE id = ${uuid(id)}`;
    }),
  });
});

export const StoredFileStoreLive = Layer.effect(StoredFileStore, makeStoredFileStore());
