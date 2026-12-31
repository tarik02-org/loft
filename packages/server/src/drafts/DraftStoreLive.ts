import { rows, uuid, uuids } from "@loft/database/Store";
import { now } from "@loft/database/time";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import { DraftStore, StoredDraft } from "./DraftStore.ts";

const asDrafts = rows(StoredDraft);

export const makeDraftStore = Effect.fn("makeDraftStore")(function* () {
  const sql = yield* SqlClient.SqlClient;

  return DraftStore.of({
    all: sql`SELECT id::text, kind, value, others FROM drafts WHERE removed_at IS NULL`.pipe(asDrafts),
    locked: (ids) =>
      sql`
        SELECT id::text, kind, CASE WHEN removed_at IS NULL THEN value END AS value, others FROM drafts
        WHERE id = ANY(${uuids(ids)}::text[]::uuid[]) ORDER BY id FOR UPDATE
      `.pipe(asDrafts),
    put: Effect.fn("DraftStore.put")(function* ({ id, kind, value, others }) {
      yield* sql`
        INSERT INTO drafts (id, kind, value, others) VALUES (${id}::uuid, ${kind}, ${value}, ${others})
        ON CONFLICT (id) DO UPDATE
        SET value = excluded.value, others = excluded.others, removed_at = NULL
      `;
    }),
    remove: Effect.fn("DraftStore.remove")(function* (id) {
      yield* sql`UPDATE drafts SET removed_at = ${yield* now}, others = NULL WHERE id = ${uuid(id)} AND removed_at IS NULL`;
    }),
    forgetPlugin: Effect.fn("DraftStore.forgetPlugin")(function* (id) {
      yield* sql`DELETE FROM drafts WHERE starts_with(kind, ${`${id}/`})`;
    }),
    forgetRemoved: Effect.fn("DraftStore.forgetRemoved")(function* (after) {
      yield* sql`
        DELETE FROM drafts WHERE removed_at < ${yield* now} - ${Duration.toSeconds(after)}::float8 * interval '1 second'
      `;
    }),
  });
});

export const DraftStoreLive = Layer.effect(DraftStore, makeDraftStore());
