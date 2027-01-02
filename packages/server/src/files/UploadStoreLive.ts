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

  const all = uploads(sql`true`);
  const get = Effect.fn("UploadStore.get")((id: AttachmentId) =>
    Effect.map(uploads(sql`id = ${uuid(id)}`), ([upload]) => upload),
  );

  const add = Effect.fn("UploadStore.add")(function* ({
    id,
    name,
    size,
    fileId,
  }: Pick<UploadRow, "id" | "name" | "size" | "fileId">) {
    yield* sql`INSERT INTO uploads (id, name, size, file_id, used_at) VALUES (${id}, ${name}, ${size}, ${fileId}, ${yield* now})`;
  });

  const advance: UploadStore["Service"]["advance"] = Effect.fnUntraced(function* (id, { from, at, hash }) {
    return yield* Effect.flatMap(now, (time) =>
      sql`
        UPDATE uploads SET at = ${at}, hashes = hashes || ${hash}::bytea, rest = NULL, used_at = ${time}
        WHERE id = ${uuid(id)} AND at = ${from} RETURNING id::text
      `.pipe(asIds, isDone),
    );
  });

  const hold: UploadStore["Service"]["hold"] = Effect.fn("UploadStore.hold")((id, { from, at, rest }) =>
    Effect.flatMap(now, (time) =>
      sql`
        UPDATE uploads SET at = ${at}, rest = ${rest}, used_at = ${time}
        WHERE id = ${uuid(id)} AND at = ${from} RETURNING id::text
      `.pipe(asIds, isDone),
    ),
  );

  const finish: UploadStore["Service"]["finish"] = Effect.fn("UploadStore.finish")((id, { from, fileId, mimeType }) =>
    Effect.flatMap(now, (time) =>
      sql`
        WITH done AS (DELETE FROM uploads WHERE id = ${uuid(id)} AND at = ${from} RETURNING id, name, size)
        INSERT INTO attachments (id, name, mime_type, size, file_id, created_at)
        SELECT id, name, ${mimeType}::text, size, ${fileId}::text::uuid, ${time} FROM done RETURNING id::text
      `.pipe(asIds, isDone),
    ),
  );

  const remove = Effect.fn("UploadStore.remove")(function* (id: AttachmentId) {
    yield* sql`DELETE FROM uploads WHERE id = ${uuid(id)}`;
  });

  const removeLeft: UploadStore["Service"]["removeLeft"] = Effect.fn("UploadStore.removeLeft")(function* (after) {
    yield* sql`
      DELETE FROM uploads WHERE used_at < ${yield* now} - ${Duration.toSeconds(after)}::float8 * interval '1 second'
    `;
  });

  return UploadStore.of({ all, get, add, advance, hold, finish, remove, removeLeft });
});

export const UploadStoreLive = Layer.effect(UploadStore, makeUploadStore());
