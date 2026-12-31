import { rows, uuid } from "@loft/database/Store";
import { now } from "@loft/database/time";
import { AttachmentId } from "@loft/domain/Attachment";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import { UploadRow, UploadStore } from "./UploadStore.ts";

const asUploads = rows(UploadRow);
const asIds = rows(Schema.Struct({ id: AttachmentId }));
/** Whether a statement has found its row as it was. */
const isDone = <E, R>(statement: Effect.Effect<ReadonlyArray<unknown>, E, R>) =>
  Effect.map(statement, ({ length }) => length > 0);

export const makeUploadStore = Effect.fn("makeUploadStore")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const uploads = (condition: Statement.Fragment) =>
    sql`
      SELECT id::text, name, size::float8 AS size, file_id::text AS "fileId", at::float8 AS at, hashes, rest
      FROM uploads WHERE ${condition}
    `.pipe(asUploads);

  return UploadStore.of({
    all: uploads(sql`true`),
    get: (id) => Effect.map(uploads(sql`id = ${uuid(id)}`), ([upload]) => upload),
    add: Effect.fn("UploadStore.add")(function* ({ id, name, size, fileId }) {
      yield* sql`INSERT INTO uploads (id, name, size, file_id, used_at) VALUES (${id}, ${name}, ${size}, ${fileId}, ${yield* now})`;
    }),
    advance: (id, { from, at, hash }) =>
      Effect.flatMap(now, (time) =>
        sql`
          UPDATE uploads SET at = ${at}, hashes = hashes || ${hash}::bytea, rest = NULL, used_at = ${time}
          WHERE id = ${uuid(id)} AND at = ${from} RETURNING id::text
        `.pipe(asIds, isDone),
      ),
    hold: (id, { from, at, rest }) =>
      Effect.flatMap(now, (time) =>
        sql`
          UPDATE uploads SET at = ${at}, rest = ${rest}, used_at = ${time}
          WHERE id = ${uuid(id)} AND at = ${from} RETURNING id::text
        `.pipe(asIds, isDone),
      ),
    finish: (id, { from, fileId, mimeType }) =>
      Effect.flatMap(now, (time) =>
        sql`
          WITH done AS (DELETE FROM uploads WHERE id = ${uuid(id)} AND at = ${from} RETURNING id, name, size)
          INSERT INTO attachments (id, name, mime_type, size, file_id, created_at)
          SELECT id, name, ${mimeType}::text, size, ${fileId}::text::uuid, ${time} FROM done RETURNING id::text
        `.pipe(asIds, isDone),
      ),
    remove: Effect.fn("UploadStore.remove")(function* (id) {
      yield* sql`DELETE FROM uploads WHERE id = ${uuid(id)}`;
    }),
    removeLeft: Effect.fn("UploadStore.removeLeft")(function* (after) {
      yield* sql`
        DELETE FROM uploads WHERE used_at < ${yield* now} - ${Duration.toSeconds(after)}::float8 * interval '1 second'
      `;
    }),
  });
});

export const UploadStoreLive = Layer.effect(UploadStore, makeUploadStore());
