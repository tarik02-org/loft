import { makeHolding } from "@loft/database/holding";
import { inserted } from "@loft/database/statements";
import { rows, uuid } from "@loft/database/Store";
import { databaseNow, now } from "@loft/database/time";
import { EnvironmentId } from "@loft/domain/Environment";
import { StorageId, StoragePlace } from "@loft/domain/Storage";
import type { Unmoved } from "@loft/domain/Storage";
import { ThreadId } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { Left, RUN_HELD, StorageRow, StorageStore } from "./StorageStore.ts";
import type { MoveRun } from "./StorageStore.ts";

const asStorages = rows(StorageRow);
const asPlaces = rows(Schema.Struct({ name: Schema.String, place: StoragePlace }));
const asIds = rows(Schema.Struct({ id: StorageId }));
const asRuns = rows(Schema.Struct({ run: Schema.String }));
const asMoving = rows(Schema.Struct({ id: StorageId, to: StorageId }));
const asFiles = rows(
  Schema.Struct({ name: Schema.String, threadId: Schema.NullOr(ThreadId), title: Schema.NullOr(Schema.String) }),
);
const asEnvironments = rows(Schema.Struct({ environmentId: EnvironmentId, name: Schema.String }));
const encodePlace = Schema.encodeEffect(Schema.fromJsonString(StoragePlace));
const encodeLeft = Schema.encodeEffect(Schema.fromJsonString(Schema.Array(Left)));

const placeJson = (place: StoragePlace) => Effect.orDie(encodePlace(place));

export const makeStorageStore = Effect.fn("makeStorageStore")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const { whileHolding } = yield* makeHolding({
    table: sql`storages`,
    left: (time) => sql`stirred_at = ${time}`,
    heldFor: RUN_HELD,
  });

  const filesNamed = (id: string) =>
    sql`
      SELECT DISTINCT a.name, t.id::text AS "threadId", t.title
      FROM attachments a LEFT JOIN LATERAL (
        SELECT b.thread_id FROM items i JOIN branches b ON b.id = i.branch_id JOIN threads o ON o.id = b.thread_id
        WHERE o.project_id IN (
          SELECT a.project_id UNION SELECT s.project_id FROM attachments_also_in s WHERE s.attachment_id = a.id
        ) AND strpos(i.head::text, a.id::text) > 0
        UNION SELECT s.thread_id FROM seen_images s WHERE s.attachment_id = a.id
        UNION SELECT a.thread_id
        ORDER BY 1 LIMIT 1
      ) at ON true LEFT JOIN threads t ON t.id = at.thread_id
      WHERE a.file_id = ${uuid(id)}
    `.pipe(
      asFiles,
      Effect.map((all) =>
        all.map(({ name, threadId, title }): Unmoved => ({
          _tag: "File",
          name,
          thread: threadId === null ? null : { id: threadId, title: title ?? "" },
        })),
      ),
    );

  const allInStore = sql`
    SELECT s.id::text, s.name, s.place, s.takes_new AS "takesNew", s.moves_to::text AS "movesTo",
      s.move_size::float8 AS "moveSize", s.move_problem AS "moveProblem", s.unmoved,
      (f.count + a.count)::float8 AS count, (f.copies + a.copies)::float8 AS copies,
      (f.size + a.size)::float8 AS size
    FROM storages s, LATERAL (
      SELECT count(*) FILTER (WHERE storage_id = s.id), count(*) FILTER (WHERE also_in = s.id) AS copies,
        coalesce(sum(size) FILTER (WHERE storage_id = s.id), 0) AS size FROM stored_files
      WHERE storage_id = s.id OR also_in = s.id
    ) f, LATERAL (
      SELECT count(*) FILTER (WHERE m.archive_in = s.id),
        count(*) FILTER (WHERE m.archive_also_in = s.id) AS copies,
        coalesce(sum(p.size) FILTER (WHERE m.archive_in = s.id), 0) AS size
      FROM machines m, LATERAL (
        SELECT sum((part->>'size')::bigint) AS size
        FROM jsonb_array_elements(m.archive->'folders') folder, jsonb_array_elements(folder->'parts') part
      ) p WHERE m.archive_in = s.id OR m.archive_also_in = s.id
    ) a
    ORDER BY s.place->>'_tag', s.created_at, s.id
  `.pipe(asStorages);

  const get = Effect.fn("StorageStore.get")((id: StorageId) =>
    Effect.map(asPlaces(sql`SELECT name, place FROM storages WHERE id = ${uuid(id)}`), ([row]) => row),
  );

  const places = Effect.map(asPlaces(sql`SELECT name, place FROM storages`), (all) => all.map(({ place }) => place));

  const fresh = Effect.map(inserted(asIds(sql`SELECT id::text FROM storages WHERE takes_new`)), ({ id }) => id);

  const add = Effect.fn("StorageStore.add")(function* (
    { name, place }: Pick<StorageRow, "name" | "place">,
    newId?: string,
  ) {
    const { id } = yield* sql`
      INSERT INTO storages (id, name, place, created_at)
      VALUES (${newId ?? sql`DEFAULT`}, ${name}, ${yield* placeJson(place)}::text::jsonb, ${yield* now})
      RETURNING id::text
    `.pipe(asIds, inserted);
    return id;
  });

  const change = Effect.fn("StorageStore.change")(function* (
    id: StorageId,
    { name, place }: Pick<StorageRow, "name" | "place">,
  ) {
    yield* sql`
      UPDATE storages SET name = ${name}, place = ${yield* placeJson(place)}::text::jsonb WHERE id = ${uuid(id)}
    `;
  });

  const use = Effect.fn("StorageStore.use")(function* (id: StorageId) {
    yield* sql`UPDATE storages SET takes_new = false WHERE takes_new AND id <> ${uuid(id)}`;
    yield* sql`UPDATE storages SET takes_new = true WHERE id = ${uuid(id)}`;
  }, sql.withTransaction);

  const remove = Effect.fn("StorageStore.remove")(function* (id: StorageId) {
    yield* sql`UPDATE stored_files SET also_in = NULL WHERE also_in = ${uuid(id)}`;
    yield* sql`UPDATE machines SET archive = archive - 'alsoIn' WHERE archive_also_in = ${uuid(id)}`;
    yield* sql`DELETE FROM storages WHERE id = ${uuid(id)}`;
  }, sql.withTransaction);

  const move = Effect.fn("StorageStore.move")(function* (id: StorageId, to: StorageId) {
    yield* sql`
      UPDATE storages SET moves_to = ${uuid(to)}, move_problem = NULL, unmoved = '[]', stirred_at = ${yield* now},
        move_size = CASE WHEN moves_to = ${uuid(to)} THEN move_size ELSE (
          SELECT coalesce(sum(size), 0) FROM stored_files WHERE storage_id = storages.id
        ) + (
          SELECT coalesce(sum((part->>'size')::bigint), 0) FROM machines m,
            jsonb_array_elements(m.archive->'folders') folder, jsonb_array_elements(folder->'parts') part
          WHERE m.archive_in = storages.id
        ) END
      WHERE id = ${uuid(id)}
    `;
  });

  const stop = Effect.fn("StorageStore.stop")(function* (id: StorageId) {
    yield* sql`UPDATE storages SET moves_to = NULL, move_problem = NULL, unmoved = '[]' WHERE id = ${uuid(id)}`;
  });

  const finish = Effect.fn("StorageStore.finish")(function* ({ from, run }: MoveRun) {
    yield* sql`UPDATE storages SET moves_to = NULL WHERE id = ${uuid(from)} AND move_run = ${uuid(run)}`;
  });

  const halt = Effect.fn("StorageStore.halt")(function* (
    { from, run }: MoveRun,
    problem: string,
    unmoved: ReadonlyArray<Left>,
  ) {
    const json = yield* Effect.orDie(encodeLeft(unmoved));
    yield* sql`
      UPDATE storages SET move_problem = ${problem}, unmoved = ${json}::text::jsonb
      WHERE id = ${uuid(from)} AND move_run = ${uuid(run)} AND moves_to IS NOT NULL
    `;
  });

  const begin = Effect.fn("StorageStore.begin")((from: StorageId, to: StorageId) =>
    sql`
      UPDATE storages SET move_run = gen_random_uuid()
      WHERE id = ${uuid(from)} AND moves_to = ${uuid(to)} AND move_problem IS NULL RETURNING move_run::text AS run
    `.pipe(
      asRuns,
      Effect.map(([row]) => (row === undefined ? undefined : { from, to, run: row.run })),
    ),
  );

  const renew = Effect.fnUntraced(function* ({ from, to, run }: MoveRun) {
    return yield* sql`
      UPDATE storages SET held_until = ${databaseNow} + ${RUN_HELD}::interval
      WHERE id = ${uuid(from)} AND moves_to = ${uuid(to)} AND move_problem IS NULL
        AND move_run = ${uuid(run)} AND held_until > ${databaseNow}
      RETURNING id::text
    `.pipe(
      asIds,
      Effect.map(({ length }) => length > 0),
    );
  });

  const stir = Effect.fn("StorageStore.stir")(function* (id: StorageId) {
    yield* sql`UPDATE storages SET stirred_at = ${yield* now} WHERE id = ${uuid(id)}`;
  });

  const moving = sql`
    SELECT id::text, moves_to::text AS "to" FROM storages WHERE moves_to IS NOT NULL AND move_problem IS NULL
  `.pipe(asMoving);

  const isArchiving = Effect.map(
    sql`SELECT 1 FROM machines WHERE wanted = 'archived' AND worker IS NOT NULL AND worker_until > ${databaseNow} LIMIT 1`,
    ({ length }) => length > 0,
  );

  const named = Effect.fn("StorageStore.named")(function* (left: ReadonlyArray<Left>) {
    const found = yield* Effect.forEach(left, (one) =>
      one._tag === "File"
        ? filesNamed(one.id)
        : sql`SELECT id::text AS "environmentId", name FROM environments WHERE id = ${uuid(one.id)}`.pipe(
            asEnvironments,
            Effect.map((all) => all.map((environment): Unmoved => ({ _tag: "Archive", ...environment }))),
          ),
    );
    return found.flat();
  });

  return StorageStore.of({
    all: allInStore,
    get,
    places,
    fresh,
    add,
    change,
    use,
    remove,
    move,
    stop,
    finish,
    halt,
    whileHolding,
    begin,
    renew,
    stir,
    moving,
    isArchiving,
    named,
  });
});

export const StorageStoreLive = Layer.effect(StorageStore, makeStorageStore());
