// @module-tag database
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { rows, uuid } from "@loft/database/Store";
import { inserted, query } from "@loft/database/statements";
import { now } from "@loft/database/time";
import { EnvironmentId } from "@loft/domain/Environment";
import { ProjectId } from "@loft/domain/Project";
import { ThreadId } from "@loft/domain/Thread";
import { expect, layer } from "@effect/vitest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { StorageStore } from "../src/blobs/StorageStore.ts";
import { StorageStoreLive } from "../src/blobs/StorageStoreLive.ts";
import { AttachmentStore } from "../src/files/AttachmentStore.ts";
import { AttachmentStoreLive } from "../src/files/AttachmentStoreLive.ts";
import { StoredFileStore } from "../src/files/StoredFileStore.ts";
import { StoredFileStoreLive } from "../src/files/StoredFileStoreLive.ts";
import { AttachmentGround, attachmentStoreContract } from "./support/contracts/attachmentStore.ts";
import { wholeIn } from "./support/contracts/storedRows.ts";
import { MigratedDatabase } from "./support/loft/migratedDatabase.ts";

const asProjects = rows(Schema.Struct({ id: ProjectId }));
const asThreads = rows(Schema.Struct({ id: ThreadId }));
const asEnvironments = rows(Schema.Struct({ id: EnvironmentId }));

const Ground = Layer.effect(
  AttachmentGround,
  Effect.map(SqlClient.SqlClient, (sql) => ({
    project: Effect.flatMap(now, (time) =>
      sql`INSERT INTO projects (zone_id, created_at, touched_at) SELECT id, ${time}, ${time} FROM zones WHERE is_usual RETURNING id::text`.pipe(
        asProjects,
        inserted,
        Effect.map(({ id }) => id),
        query,
      ),
    ),
    pin: (id) => Effect.asVoid(query(sql`UPDATE projects SET pin = 1 WHERE id = ${uuid(id)}`)),
    thread: (id) =>
      Effect.flatMap(now, (time) =>
        sql`
          INSERT INTO threads (project_id, title, model, created_at, updated_at) VALUES (${id}, 'Tides', 'demo/echo', ${time}, ${time}) RETURNING id::text
        `.pipe(
          asThreads,
          inserted,
          Effect.map((thread) => thread.id),
          query,
        ),
      ),
    environment: (name) =>
      sql`INSERT INTO environments (name, target) VALUES (${name}, '{"_tag":"Local"}') RETURNING id::text`.pipe(
        asEnvironments,
        inserted,
        Effect.map(({ id }) => id),
        query,
      ),
    removeEnvironment: (id) => Effect.asVoid(query(sql`DELETE FROM environments WHERE id = ${uuid(id)}`)),
    writes: (text, where) =>
      Effect.flatMap(now, (time) =>
        Effect.asVoid(
          query(
            where === "project"
              ? sql`INSERT INTO views (tab, key, value, changed_at) VALUES ('', ${crypto.randomUUID()}, ${text}, ${time})`
              : sql`INSERT INTO drafts (kind, value, others) VALUES ('thread', '{}', ${text})`,
          ),
        ),
      ),
    passes: (time) => {
      const by = sql`${Duration.toSeconds(time)}::float8 * interval '1 second'`;
      return Effect.asVoid(
        query(sql`UPDATE attachments SET created_at = created_at - ${by}, kept_at = kept_at - ${by}`),
      );
    },
  })),
);
const Stored = Layer.mergeAll(AttachmentStoreLive, StoredFileStoreLive, StorageStoreLive, Ground).pipe(
  Layer.provideMerge(Layer.merge(MigratedDatabase, NodeCrypto.layer)),
);
attachmentStoreContract(Stored);

layer(Stored)("the table of attachments", (it) => {
  it.effect("goes with a project, so that nobody refers to its files any more", () =>
    Effect.gen(function* () {
      const [store, files, ground] = [yield* AttachmentStore, yield* StoredFileStore, yield* AttachmentGround];
      const sql = yield* SqlClient.SqlClient;
      const projectId = yield* ground.project;
      const fileId = yield* wholeIn(yield* (yield* StorageStore).fresh);
      const file = { name: "a", mimeType: "text/plain", size: 1 };
      const id = yield* store.add({ ...file, projectId, held: { _tag: "Copy", fileId }, by: undefined });
      yield* sql`DELETE FROM projects WHERE id = ${uuid(projectId)}`;
      expect(yield* store.get(id)).toBeUndefined();
      yield* files.remove(fileId);
      expect(yield* files.get(fileId)).toBeUndefined();
    }),
  );
});
