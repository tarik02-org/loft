// @module-tag database
import { rows, uuid } from "@loft/database/Store";
import { inserted, query } from "@loft/database/statements";
import { databaseNow, now } from "@loft/database/time";
import { AttachmentId } from "@loft/domain/Attachment";
import { EnvironmentId } from "@loft/domain/Environment";
import { ProjectId } from "@loft/domain/Project";
import { ThreadId } from "@loft/domain/Thread";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { expect, layer } from "@effect/vitest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { StorageStore } from "../src/blobs/StorageStore.ts";
import { makeStorageStore, StorageStoreLive } from "../src/blobs/StorageStoreLive.ts";
import { StoredFileId } from "../src/files/StoredFiles.ts";
import { makeStoredFileQueries } from "../src/files/StoredFilesLive.ts";
import { UploadStoreLive } from "../src/files/UploadStoreLive.ts";
import { atOnce } from "./support/atOnce.ts";
import {
  begunIn,
  runningTo,
  storageHere,
  StoredGround,
  storedRowsContract,
  wholeIn,
} from "./support/contracts/storedRows.ts";
import { MigratedDatabase } from "./support/loft/migratedDatabase.ts";

const asAttachments = rows(Schema.Struct({ id: AttachmentId }));
const asFiles = rows(Schema.Struct({ fileId: Schema.NullOr(StoredFileId) }));
const asEnvironments = rows(Schema.Struct({ id: EnvironmentId }));
const asThreads = rows(Schema.Struct({ id: ThreadId, projectId: ProjectId }));

const threadCalled = Effect.fnUntraced(function* (title: string) {
  const time = yield* now;
  const sql = yield* SqlClient.SqlClient;
  return yield* sql`
    WITH project AS (INSERT INTO projects (zone_id, created_at, touched_at) SELECT id, ${time}, ${time} FROM zones WHERE is_usual RETURNING id)
    INSERT INTO threads (project_id, title, model, created_at, updated_at) SELECT id, ${title}, 'demo/echo', ${time}, ${time} FROM project
    RETURNING id::text, project_id::text AS "projectId"
  `.pipe(asThreads, inserted, query);
});

const Ground = Layer.effect(
  StoredGround,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const context = yield* Effect.context<Layer.Success<typeof NodeCrypto.layer> | SqlClient.SqlClient>();
    return {
      attachment: (name, fileId) =>
        Effect.flatMap(now, (time) =>
          sql`
            INSERT INTO attachments (name, mime_type, size, file_id, created_at) VALUES (${name}, 'text/plain', 1, ${fileId}, ${time})
            RETURNING id::text
          `.pipe(
            asAttachments,
            inserted,
            Effect.map(({ id }) => id),
            query,
          ),
        ),
      fileOf: (id) =>
        sql`SELECT file_id::text AS "fileId" FROM attachments WHERE id = ${uuid(id)}`.pipe(
          asFiles,
          Effect.map(([row]) => row?.fileId),
          query,
        ),
      thread: Effect.fnUntraced(function* (attachmentId, title) {
        const { id } = yield* Effect.provideContext(threadCalled(title), context);
        yield* query(sql`UPDATE attachments SET thread_id = ${id} WHERE id = ${uuid(attachmentId)}`);
        return id;
      }),
      machine: (name, archive) =>
        Effect.flatMap(now, (time) =>
          sql`
            WITH environment AS (
              INSERT INTO environments (name, target) VALUES (${name}, '{"_tag":"Made","templateId":"t"}') RETURNING id
            )
            INSERT INTO machines (environment_id, spec, from_template, kept, archive, since, last_active_at, created_at)
            SELECT id, '{}', '{}', true, ${archive === null ? null : JSON.stringify(archive)}::text::jsonb, ${time}, ${time}, ${time} FROM environment
            RETURNING environment_id::text AS id
          `.pipe(
            asEnvironments,
            inserted,
            Effect.map(({ id }) => id),
            query,
          ),
        ),
      another: Effect.provideContext(makeStorageStore(), context),
      passes: (time) => {
        const by = sql`${Duration.toSeconds(time)}::float8 * interval '1 second'`;
        return query(
          Effect.andThen(
            sql`UPDATE stored_files SET used_at = used_at - ${by}`,
            sql`UPDATE uploads SET used_at = used_at - ${by}`,
          ),
        );
      },
    };
  }),
);
const Stored = Layer.mergeAll(StorageStoreLive, UploadStoreLive, Ground).pipe(
  Layer.provideMerge(Layer.merge(MigratedDatabase, NodeCrypto.layer)),
);

storedRowsContract(Stored, makeStoredFileQueries());

layer(Stored)("the tables of files and storages", (it) => {
  it.effect("settle one of two equal files that are whole at the same moment", () =>
    Effect.gen(function* () {
      const files = yield* makeStoredFileQueries();
      const storage = yield* storageHere;
      const print = crypto.randomUUID();
      const [one, two] = [yield* begunIn(files, storage), yield* begunIn(files, storage)];
      const settled = yield* Effect.all([files.settle(one, print), files.settle(two, print)], { concurrency: 2 });
      expect(settled.filter(Boolean)).toHaveLength(1);
    }),
  );

  it.effect("keep a file as it is for who takes its copy away, so that nobody notes another one meanwhile", () =>
    Effect.gen(function* () {
      const [files, sql] = [yield* makeStoredFileQueries(), yield* SqlClient.SqlClient];
      const [from, to] = [yield* storageHere, yield* storageHere];
      const id = yield* wholeIn(files, from);
      yield* files.mark(id, { from, to });
      // Whoever takes it away has not written anything by then: it waits for the storage.
      const [held, isMarked] = yield* atOnce(files.held(id), files.mark(id, { from, to }), "stored_files").pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
      );
      expect([held, isMarked]).toMatchObject([{ alsoIn: to }, true]);
    }),
  );

  it.effect("end a run that was held too long ago", () =>
    Effect.gen(function* () {
      const [store, files, sql] = [yield* StorageStore, yield* makeStoredFileQueries(), yield* SqlClient.SqlClient];
      const [from, to] = [yield* storageHere, yield* storageHere];
      const run = yield* runningTo(from, to);
      const id = yield* wholeIn(files, from);
      yield* files.mark(id, { from, to });
      yield* sql`UPDATE storages SET held_until = ${databaseNow} - interval '1 second' WHERE id = ${uuid(from)}`;
      expect(yield* store.renew(run)).toBe(false);
      expect(yield* files.moveTo(id, run, false)).toBe("NoMore");
    }).pipe(Effect.scoped),
  );

  it.effect("know the conversation of a file that was sent in it, or that a call showed there", () =>
    Effect.gen(function* () {
      const time = yield* now;
      const [store, files, ground, sql] = [
        yield* StorageStore,
        yield* makeStoredFileQueries(),
        yield* StoredGround,
        yield* SqlClient.SqlClient,
      ];
      const storage = yield* storageHere;
      const [sent, seen] = [yield* wholeIn(files, storage), yield* wholeIn(files, storage)];
      const [sentId, seenId] = [yield* ground.attachment("sent.txt", sent), yield* ground.attachment("seen.png", seen)];
      const { id, projectId } = yield* threadCalled("Tides");
      yield* sql`UPDATE attachments SET project_id = ${projectId} WHERE id = ${uuid(sentId)}`;
      const head = JSON.stringify({ _tag: "User", text: "", attachments: [{ id: sentId }] });
      yield* sql`
        WITH branch AS (INSERT INTO branches (thread_id, is_current, created_at, shown_at) VALUES (${id}, true, ${time}, ${time}) RETURNING id)
        INSERT INTO items (branch_id, position, kind, head, created_at) SELECT id, 1, 'User', ${head}::text::jsonb, ${time} FROM branch
      `;
      yield* sql`
        INSERT INTO seen_images (thread_id, call_id, attachment_id, nth) VALUES (${id}, 'call', ${seenId}, 0)
      `;
      const thread = { id, title: "Tides" };
      expect(
        yield* store.named([
          { _tag: "File", id: sent },
          { _tag: "File", id: seen },
        ]),
      ).toEqual([
        { _tag: "File", name: "sent.txt", thread },
        { _tag: "File", name: "seen.png", thread },
      ]);
    }),
  );
});
